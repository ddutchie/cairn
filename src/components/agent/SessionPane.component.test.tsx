import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { TerminalSession } from "@/types";
import { useCairnStore } from "@/store";
import { SessionPane } from "./SessionPane";

/**
 * #346: a coding session's pane owns its live turn (events, approvals, busy
 * state). Sharing one pane across sessions let a background turn write into
 * whichever session was selected, so each session now keeps its own pane.
 */

vi.mock("./AgentChatPane", () => ({
  AgentChatPane: ({ session }: { session: TerminalSession }) => (
    <div data-testid={`pane-${session.sessionId}`} />
  ),
}));
vi.mock("./SessionBrowser", () => ({ SessionBrowser: () => null }));
vi.mock("./SpawnAgentModal", () => ({ SpawnAgentModal: () => null }));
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
      activeSessionId: activeId,
      activeCodingSessionId: activeId,
      chatOpen: false,
      chatPoppedOut: false,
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

describe("SessionPane coding panes", () => {
  it("keeps the previous session mounted when another is selected", () => {
    render(<TooltipProvider><SessionPane isRightPanel /></TooltipProvider>);
    expect(screen.getByTestId("pane-sess-a")).toBeInTheDocument();

    setSessions([a, b, automation], "sess-b");

    // Both panes stay mounted so the background turn keeps its own state…
    expect(screen.getByTestId("pane-sess-a")).toBeInTheDocument();
    expect(screen.getByTestId("pane-sess-b")).toBeInTheDocument();
    // …but only the selected one is visible.
    expect(screen.getByTestId("pane-sess-a").closest('[role="tabpanel"]')).toHaveAttribute("hidden");
    expect(screen.getByTestId("pane-sess-b").closest('[role="tabpanel"]')).not.toHaveAttribute("hidden");
  });

  it("does not keep an automation-dev pane after switching away", () => {
    render(<TooltipProvider><SessionPane isRightPanel /></TooltipProvider>);
    setSessions([a, b, automation], "sess-auto");
    expect(screen.getByTestId("pane-sess-auto")).toBeInTheDocument();

    setSessions([a, b, automation], "sess-b");

    expect(screen.queryByTestId("pane-sess-auto")).toBeNull();
    expect(screen.getByTestId("pane-sess-b")).toBeInTheDocument();
  });
});

describe("SessionPane chat while popped out", () => {
  it("keeps the chat panel mounted (hidden) behind the pop-out placeholder", () => {
    act(() => { useCairnStore.setState({ activeSessionId: "chat", chatPoppedOut: true }); });
    render(<TooltipProvider><SessionPane isRightPanel /></TooltipProvider>);
    expect(screen.getByText("Session is in a pop-out window")).toBeInTheDocument();
    const panel = screen.getByTestId("chat-panel");
    expect(panel.parentElement).toHaveClass("hidden");
    expect(panel.parentElement).toHaveAttribute("inert");
  });
});
