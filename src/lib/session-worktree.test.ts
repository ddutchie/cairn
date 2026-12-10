import { beforeEach, describe, expect, it, vi } from "vitest";

const worktreeCreate = vi.fn();
vi.mock("@/lib/ipc/git", () => ({ gitClient: { worktreeCreate: (...a: unknown[]) => worktreeCreate(...a) } }));

import { prepareSessionFolder, worktreeTitle } from "./session-worktree";
import type { Project } from "@/types";

const project = (patch: Partial<Project> = {}) => ({ id: "p1", codeDirectory: "/repo/app", projectSettings: {}, ...patch }) as Project;

beforeEach(() => worktreeCreate.mockReset().mockResolvedValue({ cwd: "/wt/app", path: "/wt", branch: "cairn/x-1", baseBranch: "main" }));

describe("prepareSessionFolder", () => {
  it("uses the code folder when the project doesn't ask for worktrees", async () => {
    expect(await prepareSessionFolder(project(), "s1", "x")).toEqual({ cwd: "/repo/app", worktree: null });
    expect(worktreeCreate).not.toHaveBeenCalled();
  });

  it("makes a worktree when it does", async () => {
    const folder = await prepareSessionFolder(project({ projectSettings: { sessionWorktrees: true } }), "s1", "Fix login");
    expect(worktreeCreate).toHaveBeenCalledWith("/repo/app", "s1", "Fix login");
    expect(folder).toEqual({ cwd: "/wt/app", worktree: { path: "/wt", branch: "cairn/x-1", baseBranch: "main" } });
  });
});

describe("worktreeTitle", () => {
  it("names the branch after the task, else the prompt", () => {
    expect(worktreeTitle("Ship search")).toBe("Ship search");
    expect(worktreeTitle("Ad-hoc session", "Fix the flaky login test on CI please now")).toBe("Fix the flaky login test on");
    expect(worktreeTitle("Ad-hoc session")).toBe("session");
  });
});
