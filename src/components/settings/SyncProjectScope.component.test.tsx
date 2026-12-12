/**
 * Per-project sync picker: shows what syncs here, saves the chosen projects,
 * and shows the reason when the change is refused.
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { SyncProjectScopeChange, SyncProjectScopeInfo } from "../../../shared/types/sync";

const ipc = vi.hoisted(() => ({
  info: null as unknown as SyncProjectScopeInfo,
  result: { ok: true, removedProjects: 0 } as SyncProjectScopeChange,
  saved: [] as Array<string[] | null>,
}));

vi.mock("@/lib/ipc/sync", () => ({
  syncClient: {
    projectScope: vi.fn(async () => ipc.info),
    setProjectScope: vi.fn(async (projects: string[] | null) => {
      ipc.saved.push(projects);
      return ipc.result;
    }),
  },
}));
vi.mock("@/lib/ipc/client", () => ({ errorMessage: (err: unknown) => String(err) }));

import { SyncProjectScope } from "./SyncProjectScope";

const projects = [
  { id: "p1", name: "Garden", onThisComputer: true },
  { id: "p2", name: "Taxes", onThisComputer: true },
  { id: "p3", name: "Work", onThisComputer: false },
];

describe("SyncProjectScope", () => {
  beforeEach(() => {
    ipc.saved = [];
    ipc.result = { ok: true, removedProjects: 0 };
  });

  it("narrows the whole workspace to the chosen projects and says what leaves", async () => {
    ipc.info = { scope: null, projects };
    ipc.result = { ok: true, removedProjects: 1 };
    render(<SyncProjectScope />);
    expect(await screen.findByText("All projects sync to this computer.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
    fireEvent.click(screen.getByLabelText("Taxes"));
    fireEvent.click(screen.getByLabelText("Work"));
    expect(screen.getByText(/Taxes will be removed from this computer/)).toBeInTheDocument();

    ipc.info = { scope: ["p1"], projects: [projects[0], { ...projects[2] }, { ...projects[1], onThisComputer: false }] };
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Removed 1 project from this computer/)).toBeInTheDocument();
    expect(ipc.saved).toEqual([["p1"]]);
  });

  it("goes back to the whole workspace when every project is ticked", async () => {
    ipc.info = { scope: ["p1"], projects };
    render(<SyncProjectScope />);
    expect(await screen.findByText("1 of 3 projects sync to this computer.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Choose…" }));
    fireEvent.click(screen.getByLabelText("Taxes"));
    fireEvent.click(screen.getByLabelText("Work"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Saved/)).toBeInTheDocument();
    expect(ipc.saved).toEqual([null]);
  });

  it("shows why a change was refused and keeps the choices open", async () => {
    ipc.info = { scope: null, projects };
    ipc.result = { ok: false, message: "2 items outside those projects aren't on your other devices yet." };
    render(<SyncProjectScope />);
    fireEvent.click(await screen.findByRole("button", { name: "Choose…" }));
    fireEvent.click(screen.getByLabelText("Garden"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("aren't on your other devices yet");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });
});
