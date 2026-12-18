import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TerminalSession } from "@/types";
import { useCairnStore } from "@/store";
import { AgentSessionHost } from "./AgentSessionHost";

/**
 * The Agent view's session column. Each coding session keeps its own pane once
 * shown (#346), hidden when another is selected; automation Develop sessions
 * are never kept here (they have their own modal).
 */

vi.mock("./AgentChatPane", () => ({
  AgentChatPane: ({ session }: { session: TerminalSession }) => (
    <div data-testid={`pane-${session.sessionId}`} />
  ),
}));
vi.mock("./SessionBrowser", () => ({ SessionBrowser: () => null }));
vi.mock("./SpawnAgentModal", () => ({ SpawnAgentModal: () => null }));
vi.mock("./AgentEmptyState", () => ({ AgentEmptyState: () => <div data-testid="agent-empty" /> }));
vi.mock("./TerminalManager", () => ({ TerminalManager: { delete: vi.fn() } }));
vi.mock("./TerminalTab", () => ({ TerminalTab: () => null }));
vi.mock("./SessionMount", () => ({ SessionMount: () => null }));
vi.mock("@/components/chat/chat-panel", () => ({ ChatPanel: () => <div data-testid="chat-panel" /> }));
vi.mock("./useAgentSessionActions", () => ({ useAgentSessionActions: () => ({ handleNewSession: vi.fn() }) }));
vi.mock("@/lib/ipc/agent", () => ({ agentClient: { kill: vi.fn(async () => undefined) } }));
vi.mock("@/lib/ipc/chat", () => ({
  chatClient: {
    popOut: vi.fn(async () => ({ ok: false, reason: "test" })),
    requestPopIn: vi.fn(async () => undefined),
    onChatPoppedIn: () => () => {},
    onChatPoppedOutClosed: () => () => {},
  },
}));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => false }));

function session(over: Partial<TerminalSession> & Pick<TerminalSession, "sessionId">): TerminalSession {
  return {
    taskId: over.sessionId,
    taskTitle: "Ad-hoc session",
    agentId: "cairn-agent",
    agentName: "Cairn Agent",
    projectId: "p1",
    cwd: "/tmp/project",
    status: "running",
    exitCode: null,
    spawnedAt: "2026-11-30T00:00:00.000Z",
    sessionType: "coding",
    role: "default",
    ...over,
  };
}

const project = {
  id: "p1",
  workspaceId: "w1",
  name: "Cairn",
  codeDirectory: "/tmp/project",
  createdAt: "2026-11-30T00:00:00.000Z",
  updatedAt: "2026-11-30T00:00:00.000Z",
};

function setSessions(sessions: TerminalSession[], activeId: string) {
  act(() => {
    useCairnStore.setState({
      projects: [project as never],
      activeWorkspaceId: "w1",
      activeProjectId: "p1",
      terminalSessions: sessions,
      activeAgentTab: null,
      activeCodingSessionId: activeId,
      railOpen: true, railSide: "agent",
      chatPoppedOut: false,
      poppedOutSessionId: null,
      fetchCodingSessionHistoryForProjects: (async () => undefined) as never,
    });
  });
}

const a = session({ sessionId: "sess-a" });
const b = session({ sessionId: "sess-b" });
const automation = session({ sessionId: "sess-auto", role: "automation-dev" });

beforeEach(() => {
  setSessions([a, b, automation], "sess-a");
});

describe("AgentSessionHost coding panes", () => {
  it("keeps the previous session mounted when another is selected", () => {
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    expect(screen.getByTestId("pane-sess-a")).toBeInTheDocument();

    setSessions([a, b, automation], "sess-b");

    // Both panes stay mounted so the background turn keeps its own state…
    expect(screen.getByTestId("pane-sess-a")).toBeInTheDocument();
    expect(screen.getByTestId("pane-sess-b")).toBeInTheDocument();
    // …but only the selected one is visible.
    expect(screen.getByTestId("pane-sess-a").closest('[role="tabpanel"]')).toHaveAttribute("hidden");
    expect(screen.getByTestId("pane-sess-b").closest('[role="tabpanel"]')).not.toHaveAttribute("hidden");
  });

  it("never shows an automation Develop session (it has its own modal)", () => {
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    setSessions([a, b, automation], "sess-auto");
    expect(screen.queryByTestId("pane-sess-auto")).toBeNull();
  });
});

describe("AgentSessionHost selection", () => {
  it("shows only the active project's session, and the empty state otherwise", () => {
    act(() => { useCairnStore.setState({ terminalSessions: [session({ sessionId: "other", projectId: "p2" })], activeCodingSessionId: "other" }); });
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    expect(screen.queryByTestId("pane-other")).toBeNull();
    expect(screen.getByTestId("agent-empty")).toBeInTheDocument();
  });

  it("shows a pop-out placeholder only for the session that is popped out", () => {
    act(() => { useCairnStore.setState({ chatPoppedOut: true, poppedOutSessionId: "chat-t1" }); });
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    expect(screen.getByTestId("pane-sess-a")).toBeInTheDocument();
    act(() => { useCairnStore.setState({ poppedOutSessionId: "sess-a" }); });
    expect(screen.queryByTestId("pane-sess-a")).toBeNull();
    expect(screen.getByText("Session is in a pop-out window")).toBeInTheDocument();
  });
});

describe("AgentSessionHost focus mode", () => {
  it("toggles focus mode and shows it as pressed", () => {
    act(() => { useCairnStore.setState({ agentFocusMode: false }); });
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    const toggle = screen.getByRole("button", { name: "Focus mode" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(toggle);
    expect(useCairnStore.getState().agentFocusMode).toBe(true);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
  });
});

describe("AgentSessionHost sidebar switch", () => {
  it("switches the sidebar to Chat, leaving focus mode, and hides it", () => {
    act(() => { useCairnStore.setState({ agentFocusMode: true, railOpen: true, railSide: "agent", sessionPresentation: "drawer" }); });
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    const group = screen.getByRole("group", { name: "Sidebar shows" });
    expect(screen.getByRole("button", { name: "Agent" })).toHaveAttribute("aria-pressed", "true");
    expect(Array.from(group.querySelectorAll("button"), (button) => button.textContent)).toEqual(["Chat", "Agent"]);
    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(useCairnStore.getState().railSide).toBe("chat");
    expect(useCairnStore.getState().agentFocusMode).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Hide sidebar" }));
    expect(useCairnStore.getState().railOpen).toBe(false);
    act(() => { useCairnStore.getState().toggleRail(); });
    expect(useCairnStore.getState()).toMatchObject({ railOpen: true, railSide: "chat" });
  });

  it("marks the Agent side while a session runs out of sight", () => {
    act(() => {
      useCairnStore.setState({ railOpen: true, railSide: "chat", sessionPresentation: "drawer", codingLive: { "sess-a": { running: true, retry: null, compacting: false } } });
    });
    render(<TooltipProvider><AgentSessionHost visible /></TooltipProvider>);
    expect(screen.getByRole("button", { name: "Agent, 1 running" })).toHaveAttribute("aria-pressed", "false");
    act(() => { useCairnStore.setState({ railOpen: true, railSide: "agent", codingLive: {} }); });
  });
});
