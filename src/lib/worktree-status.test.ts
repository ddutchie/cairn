import { describe, expect, it, vi } from "vitest";

const worktreeStatus = vi.fn();
vi.mock("@/lib/ipc/git", () => ({ gitClient: { worktreeStatus: (...a: unknown[]) => worktreeStatus(...a) } }));

import { refreshWorktreeStatus, worktreeCountLabel } from "./worktree-status";
import { shellVisibleIn } from "@/components/agent/AgentBottomTerminal";

describe("worktreeCountLabel", () => {
  it("is short, and empty when there is nothing", () => {
    expect(worktreeCountLabel(null)).toBe("");
    expect(worktreeCountLabel({ changedFiles: 0, commitsAhead: 0 })).toBe("");
    expect(worktreeCountLabel({ changedFiles: 3, commitsAhead: 1 })).toBe("3 changed · 1 commit");
  });
});

describe("refreshWorktreeStatus", () => {
  it("shares one read between concurrent asks", async () => {
    let resolve!: (v: unknown) => void;
    worktreeStatus.mockReturnValue(new Promise((r) => { resolve = r; }));
    const a = refreshWorktreeStatus("s1");
    const b = refreshWorktreeStatus("s1");
    resolve(null);
    await Promise.all([a, b]);
    expect(worktreeStatus).toHaveBeenCalledTimes(1);
  });
});

describe("shellVisibleIn", () => {
  const folders = ["/repo", "/wt/a"];
  it("shows a folder's own shells, shells in no folder, and shells of a folder that went away", () => {
    expect(shellVisibleIn({ folder: "/repo" }, "/repo", folders)).toBe(true);
    expect(shellVisibleIn({ folder: "/wt/a" }, "/repo", folders)).toBe(false);
    expect(shellVisibleIn({ folder: null }, "/repo", folders)).toBe(true);
    expect(shellVisibleIn({ folder: "/wt/gone" }, "/repo", folders)).toBe(true);
  });
});
