/**
 * The workbench folder switch: hidden with only the checkout; names the folder the workbench is
 * in; pins a folder or goes back to following the session.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WorkbenchFolderSwitch } from "./WorkbenchFolderSwitch";
import type { WorkbenchFolder } from "@/lib/session-worktree";

const MAIN: WorkbenchFolder = { key: "/repo", root: "/repo", branch: null, sessions: [] };
const WT: WorkbenchFolder = { key: "/wt/a", root: "/wt/a", branch: "cairn/login-1", sessions: ["Add login"] };

function open() {
  const trigger = screen.getByRole("button", { name: /Workbench folder/ });
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
}

describe("WorkbenchFolderSwitch", () => {
  it("is hidden when the project has no worktree", () => {
    const { container } = render(<WorkbenchFolderSwitch folders={[MAIN]} current="/repo" pinned={null} onChange={() => {}} />, { wrapper: TooltipProvider });
    expect(container).toBeEmptyDOMElement();
  });

  it("names the current folder and whether it is pinned", () => {
    render(<WorkbenchFolderSwitch folders={[MAIN, WT]} current="/wt/a" pinned="/wt/a" onChange={() => {}} />, { wrapper: TooltipProvider });
    expect(screen.getByRole("button", { name: "Workbench folder: cairn/login-1, pinned" })).toBeInTheDocument();
  });

  it("pins a folder, or follows the session again", () => {
    const onChange = vi.fn();
    render(<WorkbenchFolderSwitch folders={[MAIN, WT]} current="/repo" pinned={null} onChange={onChange} dirty={new Set(["/wt/a"])} />, { wrapper: TooltipProvider });
    open();
    expect(screen.getByText("Add login")).toBeInTheDocument();
    expect(screen.getByText("unsaved")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /cairn\/login-1/ }));
    expect(onChange).toHaveBeenLastCalledWith("/wt/a");
    open();
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Follow the session/ }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});
