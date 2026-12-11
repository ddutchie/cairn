/**
 * Join a workspace: a folder lookup cut short by closing the dialog never
 * leaves the previous folder's workspaces showing.
 */
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import type { DropboxSyncStatus, S3SyncStatus, SyncFolderWorkspace } from "../../../shared/types/sync";

const ipc = vi.hoisted(() => ({
  picks: [] as string[],
  lists: {} as Record<string, Promise<SyncFolderWorkspace[]>>,
  dropbox: { available: true, signedIn: false, email: null, displayName: null, connected: false } as DropboxSyncStatus,
  dropboxList: [] as SyncFolderWorkspace[],
  s3: null as S3SyncStatus | null,
  s3List: [] as SyncFolderWorkspace[],
}));

vi.mock("@/lib/ipc/sync", () => ({
  syncClient: {
    getFolder: vi.fn(async () => null),
    pickFolder: vi.fn(async () => ipc.picks.shift() ?? null),
    listFolderWorkspaces: vi.fn((folder: string) => ipc.lists[folder]),
    joinWorkspace: vi.fn(),
    dropboxStatus: vi.fn(async () => ipc.dropbox),
    s3Status: vi.fn(async () => ipc.s3),
    listServiceWorkspaces: vi.fn(async (service: string) => (service === "s3" ? ipc.s3List : ipc.dropboxList)),
    joinFromService: vi.fn(),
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
  it("opens on Dropbox when this workspace syncs through it, and can switch to a folder", async () => {
    ipc.dropbox = { available: true, signedIn: true, email: "a@example.com", displayName: "A", connected: true };
    ipc.dropboxList = [{ workspaceId: "ws-d", name: "From Dropbox", current: false }];
    ipc.picks = ["/sync/f"];
    ipc.lists = { "/sync/f": Promise.resolve([{ workspaceId: "ws-f", name: "From folder", current: false }]) };
    render(<Harness />);

    expect(await screen.findByText("From Dropbox")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Look in Dropbox/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Choose sync folder/ }));
    expect(await screen.findByText("From folder")).toBeInTheDocument();
    expect(screen.queryByText("From Dropbox")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Look in Dropbox/ })).toBeInTheDocument();
  });

  it("opens on the S3 bucket this workspace syncs through, and offers Dropbox beside it", async () => {
    ipc.dropbox = { available: true, signedIn: true, email: "a@example.com", displayName: "A", connected: false };
    ipc.dropboxList = [{ workspaceId: "ws-d", name: "From Dropbox", current: false }];
    ipc.s3 = {
      available: true,
      saved: true,
      provider: "r2",
      endpoint: "https://acct.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "notes",
      prefix: "cairn",
      accessKeyHint: "ABCD",
      connected: true,
    };
    ipc.s3List = [{ workspaceId: "ws-s", name: "From the bucket", current: false }];
    render(<Harness />);

    expect(await screen.findByText("From the bucket")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Look in your S3 bucket/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Look in Dropbox/ }));
    expect(await screen.findByText("From Dropbox")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Look in your S3 bucket/ })).toBeInTheDocument();
    ipc.s3 = null;
  });

  it("doesn't show the last folder's workspaces after closing during a new lookup", async () => {
    ipc.dropbox = { available: true, signedIn: false, email: null, displayName: null, connected: false };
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
