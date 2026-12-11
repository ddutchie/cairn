/**
 * Join a workspace: a folder lookup cut short by closing the dialog never
 * leaves the previous folder's workspaces showing.
 */
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { SyncFolderWorkspace } from "../../../shared/types/sync";

const ipc = vi.hoisted(() => ({
  picks: [] as string[],
  lists: {} as Record<string, Promise<SyncFolderWorkspace[]>>,
}));

vi.mock("@/lib/ipc/sync", () => ({
  syncClient: {
    getFolder: vi.fn(async () => null),
    pickFolder: vi.fn(async () => ipc.picks.shift() ?? null),
    listFolderWorkspaces: vi.fn((folder: string) => ipc.lists[folder]),
    joinWorkspace: vi.fn(),
  },
}));
vi.mock("@/lib/ipc/app", () => ({ appClient: { selectWorkspaceFolder: vi.fn() } }));
vi.mock("@/lib/ipc/client", () => ({ errorMessage: (err: unknown) => String(err) }));

import { JoinWorkspaceDialog } from "./JoinWorkspaceDialog";

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button onClick={() => setOpen(true)}>Reopen</button>
      <JoinWorkspaceDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

describe("JoinWorkspaceDialog", () => {
  it("doesn't show the last folder's workspaces after closing during a new lookup", async () => {
    ipc.picks = ["/sync/a", "/sync/b"];
    ipc.lists = {
      "/sync/a": Promise.resolve([{ workspaceId: "ws-a", name: "Alpha", current: false } as SyncFolderWorkspace]),
      // Folder B's lookup never finishes before the dialog is closed.
      "/sync/b": new Promise<SyncFolderWorkspace[]>(() => {}),
    };
    render(<Harness />);

    fireEvent.click(await screen.findByRole("button", { name: /Choose sync folder/ }));
    expect(await screen.findByText("Alpha")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Change/ }));
    expect(await screen.findByText(/Looking for workspaces/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByText(/Looking for workspaces/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    expect(await screen.findByText("/sync/b")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.queryByText(/Looking for workspaces/)).not.toBeInTheDocument();
  });
});
