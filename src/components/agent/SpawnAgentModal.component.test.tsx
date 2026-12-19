import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CodingAgent } from "@/store/slices/coding-agents";
import { useCairnStore } from "@/store";
import { SpawnAgentModal } from "./SpawnAgentModal";

/**
 * A user whose default agent is an external CLI (pi.dev, Claude Code, …)
 * expects New session to start that CLI, not the built-in Cairn Agent — the
 * reporter in #346 believed they were on pi.dev while every run used the
 * built-in agent.
 */

vi.mock("@/components/ui/modal-shell", () => ({
  ModalShell: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
}));
vi.mock("@/components/ui/dialog", () => ({
  DialogClose: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/ui/segmented-control", () => ({
  SegmentedControl: ({ value }: { value: string }) => (
    <div data-testid="agent-type" data-value={value} />
  ),
}));
vi.mock("@/components/ui/select", () => ({ Select: () => <div /> }));
vi.mock("@/components/ui/button", () => ({
  Button: ({ children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
    <button {...rest}>{children}</button>
  ),
}));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => true }));
vi.mock("@/lib/ipc/agent", () => ({
  agentClient: { spawn: vi.fn(), pickDirectory: vi.fn(async () => null) },
}));
vi.mock("@/lib/ipc/session", () => ({
  sessionClient: { createSession: vi.fn(async () => undefined) },
}));

const worktreeCreate = vi.fn(async () => ({ cwd: "/wt/p1", path: "/wt/p1", branch: "cairn/fix-login-1", baseBranch: "main" }));
vi.mock("@/lib/ipc/git", () => ({ gitClient: { worktreeCreate: (...a: unknown[]) => worktreeCreate(...(a as [])) } }));
vi.mock("@/store/coding-sessions", () => ({ openCodingSession: vi.fn(async () => true) }));

const project = {
  id: "p1",
  workspaceId: "w1",
  name: "Cairn",
  codeDirectory: "/tmp/project",
  createdAt: "2026-11-30T00:00:00.000Z",
  updatedAt: "2026-11-30T00:00:00.000Z",
};

function agent(over: Partial<CodingAgent> = {}): CodingAgent {
  return {
    id: "pi",
    name: "pi.dev",
    binaryPath: "pi",
    args: "--message {prompt}",
    isDefault: false,
    createdAt: "2026-11-30T00:00:00.000Z",
    updatedAt: "2026-11-30T00:00:00.000Z",
    ...over,
  };
}

function setStore(agents: CodingAgent[]) {
  act(() => {
    useCairnStore.setState({
      agents,
      projects: [project as never],
      activeProjectId: "p1",
      agentConfig: { model: "gpt-5.6-luna" } as never,
      fetchAgents: (async () => undefined) as never,
      addTerminalSession: vi.fn() as never,
      setActiveAgentTab: vi.fn() as never,
      setActiveCodingSession: vi.fn() as never,
      fetchCodingSessionHistory: (async () => undefined) as never,
      setView: vi.fn() as never,
      updateProject: vi.fn() as never,
    });
  });
}

beforeEach(() => {
  setStore([agent()]);
});

describe("SpawnAgentModal agent type", () => {
  it("opens on External Agent when a CLI is the default", () => {
    setStore([agent({ isDefault: true })]);
    render(<SpawnAgentModal open onClose={() => {}} />);
    expect(screen.getByTestId("agent-type")).toHaveAttribute("data-value", "pty");
  });

  it("opens on Cairn Agent when no external CLI is the default", () => {
    render(<SpawnAgentModal open onClose={() => {}} />);
    expect(screen.getByTestId("agent-type")).toHaveAttribute("data-value", "coding");
  });
});

describe("SpawnAgentModal new worktree", () => {
  beforeEach(() => worktreeCreate.mockClear());

  it("starts from the project's setting", () => {
    act(() => useCairnStore.setState({ projects: [{ ...project, projectSettings: { sessionWorktrees: true } } as never] }));
    render(<SpawnAgentModal open onClose={() => {}} />);
    expect(screen.getByRole("switch", { name: "New worktree" })).toHaveAttribute("aria-checked", "true");
  });

  it("makes a worktree for this session when switched on", async () => {
    act(() => useCairnStore.setState({ fetchCodingSessionHistoryForProjects: (async () => undefined) as never }));
    render(<SpawnAgentModal open onClose={() => {}} card={{ id: "c1", title: "Fix login" } as never} />);
    const toggle = screen.getByRole("switch", { name: "New worktree" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", metaKey: true });
    await waitFor(() => expect(worktreeCreate).toHaveBeenCalledWith("/tmp/project", expect.any(String), "Fix login"));
  });

  it("starts in the code folder when left off", async () => {
    act(() => useCairnStore.setState({ fetchCodingSessionHistoryForProjects: (async () => undefined) as never }));
    const onClose = vi.fn();
    const onSpawned = vi.fn();
    render(<SpawnAgentModal open onClose={onClose} onSpawned={onSpawned} card={{ id: "c1", title: "Fix login" } as never} />);
    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSpawned).toHaveBeenCalled();
    expect(worktreeCreate).not.toHaveBeenCalled();
  });
});
