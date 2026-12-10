import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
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
