import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ipc/client", async (orig) => ({ ...(await orig<object>()), hasElectron: () => true }));
vi.mock("@/lib/ipc/session", () => ({
  sessionClient: {
    getSessionMessages: vi.fn(async () => ({ messages: [] })),
    restoreContext: vi.fn(async () => undefined),
    listSessions: vi.fn(async () => []),
    isRunning: vi.fn(async () => ({ running: false })),
    deleteSession: vi.fn(async () => undefined),
  },
}));

import { useCairnStore } from "@/store";
import { sessionClient } from "@/lib/ipc/session";
import { makeCodingSessionSummary, makeCodingTerminalSession } from "@/test-utils/agent-session-fixtures";
import { openCodingSession, restoreCodingForProject } from "./coding-sessions";

const project = (id: string, workspaceId = "w1", codeDirectory: string | null = `/code/${id}`) =>
  ({ id, workspaceId, name: id, codeDirectory, createdAt: "", updatedAt: "" }) as never;

const s = () => useCairnStore.getState();
/** A listed row, as the session list returns it (with its role). */
const row = (over: Parameters<typeof makeCodingSessionSummary>[0]) => ({ role: "default" as const, ...makeCodingSessionSummary(over) });

afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sessionClient.listSessions).mockResolvedValue([]);
  useCairnStore.setState({
    workspaces: [{ id: "w1" }, { id: "w2" }] as never,
    projects: [project("p1"), project("p2"), project("p3", "w2"), project("plain", "w1", null)],
    activeWorkspaceId: "w1",
    activeProjectId: "p1",
    terminalSessions: [],
    activeAgentTab: null,
    activeCodingSessionId: null,
    activeCodingByProject: {},
    codingSessionHistory: [],
    chatOpen: false,
    sessionLoad: { status: "idle" },
  });
});

describe("openCodingSession", () => {
  it("switches to the session's project, loads it, selects it and remembers it there", async () => {
    const summary = makeCodingSessionSummary({ id: "s2", projectId: "p2" });
    useCairnStore.setState({ codingSessionHistory: [summary] });

    expect(await openCodingSession("s2")).toBe(true);

    expect(s().activeProjectId).toBe("p2");
    expect(s().terminalSessions.map((t) => t.sessionId)).toEqual(["s2"]);
    expect(s().activeCodingSessionId).toBe("s2");
    expect(s().activeAgentTab).toBeNull();
    expect(s().activeCodingByProject).toEqual({ p2: "s2" });
    expect(s().sessionLoad).toEqual({ status: "ready", sessionId: "s2" });
  });

  it("switches workspace first for a project in another workspace", async () => {
    const summary = makeCodingSessionSummary({ id: "s3", projectId: "p3" });
    await openCodingSession("s3", { summary });
    expect(s().activeWorkspaceId).toBe("w2");
    expect(s().activeProjectId).toBe("p3");
  });

  it("finds a session it has no summary for in its project's list", async () => {
    vi.mocked(sessionClient.listSessions).mockImplementation(async (projectId: string) =>
      projectId === "p2" ? [row({ id: "s9", projectId: "p2" })] : []);
    expect(await openCodingSession("s9")).toBe(true);
    expect(s().activeProjectId).toBe("p2");
    expect(s().activeCodingSessionId).toBe("s9");
  });

  it("reports a session that cannot be found and selects nothing", async () => {
    expect(await openCodingSession("missing")).toBe(false);
    expect(s().activeCodingSessionId).toBeNull();
    expect(s().sessionLoad).toMatchObject({ status: "error", sessionId: "missing" });
  });

  it("lets only the latest open select its session", async () => {
    let release!: () => void;
    vi.mocked(sessionClient.getSessionMessages).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({ messages: [] }); }));
    const slow = makeCodingSessionSummary({ id: "slow", projectId: "p1" });
    const fast = makeCodingSessionSummary({ id: "fast", projectId: "p1" });
    const first = openCodingSession("slow", { summary: slow });
    const second = openCodingSession("fast", { summary: fast });
    expect(await second).toBe(true);
    release();
    expect(await first).toBe(false);
    expect(s().activeCodingSessionId).toBe("fast");
  });

  it("remembers the view it came from for the Back link, across a project switch", async () => {
    useCairnStore.setState({ activeView: "board", lastContentView: "board", activeProjectId: "p1", terminalSessions: [makeCodingTerminalSession({ sessionId: "s9", projectId: "p2" })] });
    await openCodingSession("s9");
    expect(s().activeProjectId).toBe("p2");
    expect(s().activeView).toBe("agent");
    expect(s().agentReturnView).toBe("board");
  });

  it("shows the session in the Agent view, not the chat drawer", async () => {
    useCairnStore.setState({ activeView: "board", lastContentView: "board", terminalSessions: [makeCodingTerminalSession({ sessionId: "s1", projectId: "p1" })] });
    await openCodingSession("s1");
    expect(s().activeView).toBe("agent");
    expect(s().chatOpen).toBe(false);
    expect(s().activeAgentTab).toBeNull();
  });
});

describe("restoreCodingForProject", () => {
  it("brings back the session a project last showed", async () => {
    useCairnStore.setState({
      terminalSessions: [
        makeCodingTerminalSession({ sessionId: "a1", projectId: "p1" }),
        makeCodingTerminalSession({ sessionId: "b1", projectId: "p2" }),
      ],
      activeCodingSessionId: "a1",
      activeCodingByProject: { p1: "a1", p2: "b1" },
      activeProjectId: "p2",
    });
    await restoreCodingForProject("p2");
    expect(s().activeCodingSessionId).toBe("b1");
  });

  it("loads the project's newest session (never an automation one) when it has none remembered", async () => {
    vi.mocked(sessionClient.listSessions).mockResolvedValue([
      { ...row({ id: "dev", projectId: "p2" }), role: "automation-dev" as const },
      row({ id: "new", projectId: "p2" }),
      row({ id: "old", projectId: "p2" }),
    ]);
    useCairnStore.setState({ activeProjectId: "p2" });
    await restoreCodingForProject("p2");
    expect(s().activeCodingSessionId).toBe("new");
    expect(s().terminalSessions.map((t) => t.sessionId)).toEqual(["new"]);
  });

  it("shows the empty state for a project with no sessions instead of another project's", async () => {
    useCairnStore.setState({
      terminalSessions: [makeCodingTerminalSession({ sessionId: "a1", projectId: "p1" })],
      activeCodingSessionId: "a1",
      activeProjectId: "p2",
    });
    await restoreCodingForProject("p2");
    expect(s().activeCodingSessionId).toBeNull();
  });

  it("does not override the session an open is switching to", async () => {
    vi.mocked(sessionClient.listSessions).mockResolvedValue([row({ id: "newest", projectId: "p2" })]);
    const summary = makeCodingSessionSummary({ id: "chosen", projectId: "p2" });
    const opening = openCodingSession("chosen", { summary });
    await restoreCodingForProject("p2");
    await opening;
    expect(s().activeCodingSessionId).toBe("chosen");
  });

  it("leaves the selection alone for a project without a codebase", async () => {
    useCairnStore.setState({ activeCodingSessionId: "a1", activeProjectId: "plain" });
    await restoreCodingForProject("plain");
    expect(s().activeCodingSessionId).toBe("a1");
    expect(sessionClient.listSessions).not.toHaveBeenCalled();
  });
});

describe("activeCodingByProject", () => {
  it("forgets a session when it is removed", () => {
    useCairnStore.setState({
      terminalSessions: [makeCodingTerminalSession({ sessionId: "a1", projectId: "p1" })],
      activeCodingSessionId: "a1",
      activeCodingByProject: { p1: "a1" },
    });
    s().removeTerminalSession("a1");
    expect(s().activeCodingByProject).toEqual({});
    expect(s().activeCodingSessionId).toBeNull();
  });

  it("brings a project's session back when deleting it fails", async () => {
    vi.stubGlobal("window", new EventTarget());
    vi.mocked(sessionClient.deleteSession).mockRejectedValueOnce(new Error("git said no"));
    useCairnStore.setState({
      codingSessionHistory: [makeCodingSessionSummary({ id: "a1", projectId: "p1" })],
      activeCodingSessionId: "a1",
      activeCodingByProject: { p1: "a1", p2: "b1" },
    });
    expect(await s().deleteCodingSessionFromHistory("a1")).toBe(false);
    expect(sessionClient.deleteSession).toHaveBeenCalled();
    expect(s().activeCodingByProject).toEqual({ p1: "a1", p2: "b1" });
    expect(s().activeCodingSessionId).toBe("a1");
  });

  it("says where the work is when the session's worktree couldn't be removed", async () => {
    vi.mocked(sessionClient.deleteSession).mockResolvedValueOnce({ keptWorktree: { path: "/wt/abc", branch: "cairn/fix-abc", reason: "locked" } });
    const heard: string[] = [];
    const listen = (e: Event) => heard.push((e as CustomEvent<{ message: string }>).detail.message);
    vi.stubGlobal("window", new EventTarget());
    window.addEventListener("cairn:ipc-error", listen);
    useCairnStore.setState({ codingSessionHistory: [makeCodingSessionSummary({ id: "a1", projectId: "p1" })] });
    expect(await s().deleteCodingSessionFromHistory("a1")).toBe(true);
    expect(s().codingSessionHistory).toEqual([]);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain("/wt/abc");
    expect(heard[0]).toContain("cairn/fix-abc");
  });
});
