import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import type { CodingSessionSummary } from "@/types";
import { SessionBrowser } from "./SessionBrowser";

/** The sidebar's Conversations list: a Chats | Agent toggle, and a search across both kinds. */

const openSession = vi.fn(async () => true);
let running = new Set<string>();
vi.mock("./useSessionNavigation", () => ({ useSessionNavigation: () => ({ openSession }) }));
vi.mock("@/hooks/useSessionRunningIds", () => ({ useSessionRunningIds: () => running }));
vi.mock("./useTopicGroups", () => ({ useTopicGroups: () => ({ state: { status: "idle" }, regroup: vi.fn(), rename: vi.fn() }) }));

const coding = (id: string, title: string, updatedAt = "2026-12-01T00:00:00Z"): CodingSessionSummary => ({
  id, projectId: "p1", taskTitle: title, taskId: null, cwd: "/repo", mode: "execute",
  planNoteId: null, planContent: null, status: "exited", spawnedAt: updatedAt, updatedAt,
});

function setup({ codeDirectory = "/repo" as string | null, codingSessions = [coding("c1", "Fix routing")] } = {}) {
  act(() => {
    useCairnStore.setState({
      projects: [{ id: "p1", workspaceId: "w1", name: "Cairn", codeDirectory } as never],
      activeWorkspaceId: "w1",
      activeProjectId: "p1",
      chatThreads: [{ id: "t1", title: "Routing ideas", workspaceId: "w1", projectId: "p1", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-02T00:00:00Z" } as never],
      chatMessages: [],
      codingSessionHistory: codingSessions,
      terminalSessions: [],
      activeView: "board",
      chatOpen: false,
    });
  });
  return render(<TooltipProvider><SessionBrowser projectId="p1" variant="project" inline /></TooltipProvider>);
}

const rows = () => screen.queryAllByRole("option").map((o) => o.textContent ?? "");

beforeEach(() => {
  sessionStorage.clear();
  running = new Set();
  openSession.mockClear();
});

describe("SessionBrowser — sidebar Chats | Agent toggle", () => {
  it("lists chats by default and agent sessions on the Agent side", () => {
    setup();
    expect(rows().join()).toContain("Routing ideas");
    expect(rows().join()).not.toContain("Fix routing");

    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    expect(rows().join()).toContain("Fix routing");
    expect(rows().join()).not.toContain("Routing ideas");
    expect(screen.getByRole("button", { name: "Agent" })).toHaveAttribute("aria-pressed", "true");
  });

  it("remembers the choice for the window", () => {
    const { unmount } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    unmount();
    setup();
    expect(screen.getByRole("button", { name: "Agent" })).toHaveAttribute("aria-pressed", "true");
  });

  it("hides the toggle on a project with no code folder and no agent sessions", () => {
    setup({ codeDirectory: null, codingSessions: [] });
    expect(screen.queryByRole("group", { name: "Show conversations" })).not.toBeInTheDocument();
    expect(rows().join()).toContain("Routing ideas");
  });

  it("keeps the toggle for old agent sessions after the code folder is gone", () => {
    setup({ codeDirectory: null });
    expect(screen.getByRole("group", { name: "Show conversations" })).toBeInTheDocument();
  });

  it("searches both kinds, grouped", () => {
    setup();
    fireEvent.change(screen.getByPlaceholderText("Search conversations"), { target: { value: "routing" } });
    expect(within(screen.getByRole("group", { name: "Chats" })).getByText("Routing ideas")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Agent" })).getByText("Fix routing")).toBeInTheDocument();
  });

  it("groups agent sessions as Running then Recent, and caps Recent", () => {
    const many = Array.from({ length: 13 }, (_, i) => coding(`c${i}`, `Session ${i}`, `2026-12-${String(i + 1).padStart(2, "0")}T00:00:00Z`));
    running = new Set(["c0"]);
    setup({ codingSessions: many });
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    expect(within(screen.getByRole("group", { name: "Running" })).getAllByRole("option")).toHaveLength(1);
    expect(within(screen.getByRole("group", { name: "Recent" })).getAllByRole("option")).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Show all (2 more)" }));
    expect(within(screen.getByRole("group", { name: "Recent" })).getAllByRole("option")).toHaveLength(12);
  });

  it("puts sessions that need you first, and says so on the switch", () => {
    setup({ codingSessions: [coding("c1", "Fix routing"), coding("c2", "Waiting one")] });
    act(() => {
      useCairnStore.setState({ terminalSessions: [{
        sessionId: "c2", sessionType: "coding", projectId: "p1", taskId: "c2", taskTitle: "Waiting one", agentId: "a", agentName: "A",
        status: "running", exitCode: null, spawnedAt: "",
        messages: [{ id: "m", role: "assistant", content: "", timestamp: "", toolCalls: [{ callId: "x", name: "bash", label: "bash", running: true, ok: true, confirmRequired: true }] }],
      } as never] });
    });
    const toggle = screen.getByRole("button", { name: "Agent, 1 needs you" });
    fireEvent.click(toggle);
    expect(within(screen.getByRole("group", { name: "Needs you" })).getByText("Waiting one")).toBeInTheDocument();
    expect(within(screen.getByRole("group", { name: "Recent" })).queryByText("Waiting one")).not.toBeInTheDocument();
  });

  it("opens an agent row through session navigation (which shows the Agent view)", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Agent" }));
    fireEvent.click(screen.getByRole("option", { name: /Fix routing/ }));
    expect(openSession).toHaveBeenCalledWith({ sourceId: "c1", kind: "coding", projectId: "p1" }, "drawer");
  });
});
