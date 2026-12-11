/**
 * The worktree bar: shown only for a session with a worktree; says what it
 * holds; merges; and when the worktree is removed the session carries on in
 * the main checkout.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { CodingSessionSummary, TerminalSession } from "@/types";

const worktreeStatus = vi.fn();
const worktreeMerge = vi.fn();
const worktreeRemove = vi.fn();
vi.mock("@/lib/ipc/git", () => ({
  gitClient: {
    worktreeStatus: (...a: unknown[]) => worktreeStatus(...a),
    worktreeMerge: (...a: unknown[]) => worktreeMerge(...a),
    worktreeRemove: (...a: unknown[]) => worktreeRemove(...a),
  },
}));

import { SessionWorktreeBar, worktreeSummary } from "./SessionWorktreeBar";

const summary = (patch: Partial<CodingSessionSummary> = {}): CodingSessionSummary => ({
  id: "s1", projectId: "p1", taskTitle: "Add login", taskId: null, cwd: "/wt/app", mode: "execute",
  planNoteId: null, planContent: null, status: "running", spawnedAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z",
  worktree: { path: "/wt", branch: "cairn/add-login-1", baseBranch: "main" }, ...patch,
});
const session = { sessionId: "s1", taskTitle: "Add login", projectId: "p1", cwd: "/wt/app", sessionType: "coding", messages: [] } as unknown as TerminalSession;

beforeEach(() => {
  worktreeStatus.mockReset().mockResolvedValue({ branch: "cairn/add-login-1", baseBranch: "main", exists: true, changedFiles: 2, commitsAhead: 1 });
  worktreeMerge.mockReset().mockResolvedValue({ commits: 2 });
  worktreeRemove.mockReset().mockResolvedValue({ ok: true, cwd: "/repo/app" });
  act(() => useCairnStore.setState({ codingSessionHistory: [summary()], terminalSessions: [session], codingLive: {} }));
});

describe("worktreeSummary", () => {
  it("names files and commits", () => {
    expect(worktreeSummary({ changedFiles: 1, commitsAhead: 0 })).toBe("1 file changed");
    expect(worktreeSummary({ changedFiles: 2, commitsAhead: 3 })).toBe("2 files changed · 3 commits");
    expect(worktreeSummary({ changedFiles: 0, commitsAhead: 0 })).toBe("No changes yet");
  });
});

describe("SessionWorktreeBar", () => {
  it("shows nothing for a session without a worktree", () => {
    act(() => useCairnStore.setState({ codingSessionHistory: [summary({ worktree: null })] }));
    const { container } = render(<SessionWorktreeBar session={session} />, { wrapper: TooltipProvider });
    expect(container).toBeEmptyDOMElement();
  });

  it("shows the branch and what it holds, and merges it", async () => {
    render(<SessionWorktreeBar session={session} />, { wrapper: TooltipProvider });
    expect(screen.getByText("cairn/add-login-1")).toBeInTheDocument();
    expect(await screen.findByText(/2 files changed · 1 commit/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Merge into main/ }));
    expect(await screen.findByRole("status")).toHaveTextContent("Merged 2 commits into main.");
    expect(worktreeMerge).toHaveBeenCalledWith("s1", "Add login");
  });

  it("reports a merge it couldn't make", async () => {
    worktreeMerge.mockRejectedValue(new Error("Your checkout of main has uncommitted changes."));
    render(<SessionWorktreeBar session={session} />, { wrapper: TooltipProvider });
    await screen.findByText(/2 files changed/);
    fireEvent.click(screen.getByRole("button", { name: /Merge into main/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("uncommitted changes");
  });

  it("moves the session to the main checkout when the worktree is removed", async () => {
    render(<SessionWorktreeBar session={session} />, { wrapper: TooltipProvider });
    await screen.findByText(/2 files changed/);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Worktree actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByText("Remove worktree, keep branch"));
    await waitFor(() => expect(worktreeRemove).toHaveBeenCalledWith("s1", "Add login", false));
    await waitFor(() => expect(useCairnStore.getState().codingSessionHistory[0].worktree).toBeNull());
    expect(useCairnStore.getState().terminalSessions[0].cwd).toBe("/repo/app");
  });

  it("moves a fork sharing the worktree to the main checkout too", async () => {
    const fork = { ...session, sessionId: "s2", taskTitle: "Add login (fork)" } as TerminalSession;
    act(() => useCairnStore.setState({
      codingSessionHistory: [summary(), summary({ id: "s2", taskTitle: "Add login (fork)" })],
      terminalSessions: [session, fork],
    }));
    worktreeRemove.mockResolvedValue({ ok: true, cwd: "/repo/app", moved: [{ sessionId: "s1", cwd: "/repo/app" }, { sessionId: "s2", cwd: "/repo/app" }] });
    render(<SessionWorktreeBar session={session} />, { wrapper: TooltipProvider });
    await screen.findByText(/2 files changed/);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Worktree actions" }), { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByText("Remove worktree, keep branch"));
    await waitFor(() => expect(useCairnStore.getState().codingSessionHistory.every((h) => h.worktree === null)).toBe(true));
    expect(useCairnStore.getState().terminalSessions.map((t) => t.cwd)).toEqual(["/repo/app", "/repo/app"]);
  });

  it("keeps merge and remove off while the session is working", async () => {
    act(() => useCairnStore.setState({ codingLive: { s1: { running: true, retry: null, compacting: false } } }));
    render(<SessionWorktreeBar session={session} />, { wrapper: TooltipProvider });
    await screen.findByText(/2 files changed/);
    expect(screen.getByRole("button", { name: /Merge into main/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Worktree actions" })).toBeDisabled();
  });
});
