/** A coding session in its own worktree shows its branch and what it changed in the session lists. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const worktreeStatus = vi.fn();
vi.mock("@/lib/ipc/git", () => ({ gitClient: { worktreeStatus: (...a: unknown[]) => worktreeStatus(...a) } }));

import { SessionRow } from "./SessionRow";
import type { SessionSummary } from "@/lib/session-registry";

const row = (patch: Partial<SessionSummary> = {}): SessionSummary => ({
  id: "coding:s1", sourceId: "s1", kind: "coding", title: "Add login", updatedAt: "2026-12-01T00:00:00Z", projectId: "p1",
  status: "exited", mode: "execute", worktreeBranch: "cairn/add-login-1", ...patch,
});

beforeEach(() => worktreeStatus.mockReset().mockResolvedValue({ branch: "cairn/add-login-1", baseBranch: "main", exists: true, changedFiles: 3, commitsAhead: 2 }));

describe("SessionRow worktree badge", () => {
  it("shows the branch and counts on a full row", async () => {
    render(<SessionRow session={row()} selected={false} running={false} onSelect={() => {}} />);
    expect(screen.getByText("cairn/add-login-1")).toBeInTheDocument();
    expect(await screen.findByText("3 changed · 2 commits")).toBeInTheDocument();
    expect(worktreeStatus).toHaveBeenCalledWith("s1");
  });

  it("keeps a compact row short: the counts, with the branch in its label", async () => {
    render(<SessionRow session={row({ sourceId: "s2" })} selected={false} running={false} onSelect={() => {}} compact />);
    expect(await screen.findByText("3 · 2 commits")).toBeInTheDocument();
    expect(screen.getByRole("option")).toHaveAccessibleName(/branch cairn\/add-login-1/);
  });

  it("shows nothing for a session without a worktree", () => {
    render(<SessionRow session={row({ worktreeBranch: null, sourceId: "s3" })} selected={false} running={false} onSelect={() => {}} />);
    expect(screen.queryByTestId("session-row-worktree")).toBeNull();
    expect(worktreeStatus).not.toHaveBeenCalled();
  });
});
