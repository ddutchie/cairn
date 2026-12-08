/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

const { ipcResult } = vi.hoisted(() => ({ ipcResult: vi.fn() }));
vi.mock("../ipc", () => ({
  ipc: vi.fn(),
  ipcAwait: vi.fn(),
  ipcResult: (...args: unknown[]) => ipcResult(...args),
  isElectron: () => true,
}));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => true, reportIpcError: vi.fn() }));

import { createWorkspaceSlice } from "./workspace";

function makeStore() {
  let state: any = {};
  const set = (u: any) => { state = { ...state, ...(typeof u === "function" ? u(state) : u) }; };
  const get = () => state;
  state = {
    ...createWorkspaceSlice(set as any, get as any, {} as any),
    activeWorkspaceId: "w1",
    activeProjectId: "p1",
    projects: [
      { id: "p1", workspaceId: "w1", name: "One" },
      { id: "p2", workspaceId: "w1", name: "Two" },
    ],
    notes: [{ id: "n1", projectId: "p1" }],
    columns: [],
    cards: [{ id: "c1", projectId: "p1" }],
    persist: vi.fn(),
    setActiveProject: vi.fn((id: string | null) => { state = { ...state, activeProjectId: id }; }),
  };
  return { get };
}

describe("deleteProjectAndWait", () => {
  beforeEach(() => ipcResult.mockReset());

  it("keeps the project in the store when the database delete fails", async () => {
    ipcResult.mockResolvedValue({ error: "disk is locked" });
    const { get } = makeStore();
    await expect(get().deleteProjectAndWait("p1")).rejects.toThrow("disk is locked");
    expect(get().projects.map((p: any) => p.id)).toEqual(["p1", "p2"]);
    expect(get().notes).toHaveLength(1);
    expect(get().activeProjectId).toBe("p1");
  });

  it("drops the project and moves to the next one once the delete is saved", async () => {
    ipcResult.mockResolvedValue({ data: null });
    const { get } = makeStore();
    await get().deleteProjectAndWait("p1");
    expect(get().projects.map((p: any) => p.id)).toEqual(["p2"]);
    expect(get().notes).toHaveLength(0);
    expect(get().cards).toHaveLength(0);
    expect(get().setActiveProject).toHaveBeenCalledWith("p2");
  });
});
