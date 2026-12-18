/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from "vitest";
import { createTerminalSessionsSlice, currentWorkbenchFolder, selectVisibleWorkbenchTabs, type TerminalSession } from "./terminal-sessions";
import { normalizeAgentSessionPayload } from "@/lib/conversation/session";
import { collectPendingApprovals, suppressInlineApprovals } from "@/lib/conversation/docked-approvals";
import { makeAgentSessionMessage, makeCodingTerminalSession } from "@/test-utils/agent-session-fixtures";

describe("createTerminalSessionsSlice — openSession", () => {
  function setup() {
    let state: any = {
      setActiveChatThreadId: (id: string) => { state.activeChatThreadId = id; },
      setSessionPresentation: (presentation: string) => { state.sessionPresentation = presentation; },
    };
    const mockSet = (updater: any) => {
      const next = typeof updater === "function" ? updater(state) : updater;
      state = { ...state, ...next };
    };
    const mockGet = () => state;
    const slice = createTerminalSessionsSlice(mockSet, mockGet, {} as any);
    state = { ...state, ...slice };
    return { get: () => state };
  }

  it("selects a Chat thread and its requested presentation together", () => {
    const { get } = setup();

    get().openSession("thread-1", "chat", "center");

    expect(get().activeChatThreadId).toBe("thread-1");
    expect(get().sessionPresentation).toBe("center");
  });

  it("shows a Terminal session as an Agent view tab, and a Coding session on the coding tab", () => {
    const { get } = setup();

    get().openSession("pty-1", "terminal");
    expect(get().activeAgentTab).toBe("pty-1");

    get().openSession("coding-1", "coding");
    expect(get().activeAgentTab).toBeNull();
  });

  it("keeps one mounted session when two resume requests finish for the same ID", () => {
    const { get } = setup();
    const session: TerminalSession = {
      sessionId: "coding-1",
      sessionType: "coding",
      taskId: "task",
      taskTitle: "Session",
      agentId: "agent",
      agentName: "Cairn Agent",
      projectId: "project",
      cwd: "/repo",
      status: "running",
      exitCode: null,
      spawnedAt: "2026-11-30T00:00:00Z",
      messages: [{ id: "message", role: "assistant", content: "Live reply", timestamp: "2026-11-30T00:00:01Z" }],
    };
    get().addTerminalSession(session);
    get().addTerminalSession({ ...session, messages: [] });

    expect(get().terminalSessions).toEqual([session]);
    expect(get().terminalSessions[0]).toBe(session);
  });

  it("cycles the Agent view's tabs: the coding session, then each external agent", () => {
    const { get } = setup();
    const pty = (sessionId: string) => ({ sessionId, sessionType: "pty", projectId: "p", taskId: sessionId, taskTitle: sessionId, agentId: "a", agentName: "A", status: "running", exitCode: null, spawnedAt: "" }) as TerminalSession;
    get().addTerminalSession(pty("pty-1"));
    get().addTerminalSession(pty("pty-2"));
    get().cycleAgentTab(1);
    expect(get().activeAgentTab).toBe("pty-1");
    get().cycleAgentTab(1);
    get().cycleAgentTab(1);
    expect(get().activeAgentTab).toBeNull();
    get().cycleAgentTab(-1);
    expect(get().activeAgentTab).toBe("pty-2");
  });

  it("toggles the shell and focus mode", () => {
    const { get } = setup();
    const shell = get().agentShellCollapsed;
    get().toggleAgentShell();
    expect(get().agentShellCollapsed).toBe(!shell);
    get().toggleAgentFocusMode();
    expect(get().agentFocusMode).toBe(true);
  });

  it("hides the Agent view's sidebar: leaves focus mode and closes a chat shown in it", () => {
    const { get } = setup();
    // The ui slice's chat drawer, stubbed: open, as a drawer.
    const s = get();
    s.chatOpen = true;
    s.sessionPresentation = "drawer";
    s.toggleChat = () => { const cur = get(); cur.chatOpen = !cur.chatOpen; };
    if (!get().agentFocusMode) get().toggleAgentFocusMode();
    get().setAgentSidebarHidden(true);
    expect(get().agentSidebarHidden).toBe(true);
    expect(get().agentFocusMode).toBe(false);
    expect(get().chatOpen).toBe(false);
    get().setAgentSidebarHidden(false);
    expect(get().agentSidebarHidden).toBe(false);
  });

  it("restores child approval nonces and continues a normalized child transcript", () => {
    const { get } = setup();
    const { messages } = normalizeAgentSessionPayload({ messages: [makeAgentSessionMessage()] });
    get().addTerminalSession(makeCodingTerminalSession({ messages }));
    get().setAgentToolConfirmRequired("coding-session", "child-call", true, "child-nonce", "Needs approval");

    const restored = get().terminalSessions[0].messages;
    expect(collectPendingApprovals(restored)).toMatchObject([{ subagentId: "child-session", call: { callId: "child-call", confirmRequired: true, approvalNonce: "child-nonce", approvalReason: "Needs approval" } }]);
    expect(suppressInlineApprovals(restored)[0].subagents![0].messages[0].toolCalls![0].confirmRequired).toBe(false);
    expect(restored[0].subagents[0].messages[0].toolCalls[0].confirmRequired).toBe(true);

    get().setAgentToolConfirmRequired("coding-session", "child-call", false);
    expect(collectPendingApprovals(get().terminalSessions[0].messages)).toEqual([]);
    expect(get().terminalSessions[0].messages[0].subagents[0].messages[0].toolCalls[0].approvalNonce).toBeUndefined();
    get().ensureAgentSubagent("coding-session", "child-session");
    get().appendAgentSubagentThought("coding-session", "child-session", "More thinking");
    get().appendAgentSubagentToken("coding-session", "child-session", "More findings");
    const child = get().terminalSessions[0].messages[0].subagents[0];
    expect(child.running).toBe(true);
    expect(child.messages).toHaveLength(2);
    expect(child.messages[0].content).toBe("Child findings");
    expect(child.messages[1]).toMatchObject({ content: "More findings", reasoning: "More thinking", isStreaming: true });
  });

  it("tracks transient session loading state", () => {
    const { get } = setup();

    get().setSessionLoad({ status: "loading", sessionId: "coding-1" });
    expect(get().sessionLoad).toEqual({ status: "loading", sessionId: "coding-1" });

    get().setSessionLoad({ status: "ready", sessionId: "coding-1" });
    expect(get().sessionLoad).toEqual({ status: "ready", sessionId: "coding-1" });
  });
});

describe("createTerminalSessionsSlice — workbench folders", () => {
  const MAIN = "/repo";
  const WT = "/wt/abc";
  function setup() {
    let state: any = {};
    const mockSet = (updater: any) => {
      const next = typeof updater === "function" ? updater(state) : updater;
      state = { ...state, ...next };
    };
    const slice = createTerminalSessionsSlice(mockSet, () => state, {} as any);
    state = { ...state, ...slice };
    return { get: () => state };
  }
  const shownKeys = (s: any) => selectVisibleWorkbenchTabs(s).map((t) => t.key);

  it("shows each folder's own files, and remembers each folder's selection", () => {
    const { get } = setup();
    get().setWorkbenchFolders([MAIN, WT], MAIN);
    get().openWorkbenchItem({ kind: "file", path: "/repo/a.ts" });
    get().openWorkbenchItem({ kind: "note", id: "n1" });
    // The shown session moves to its worktree: the checkout's file hides, the note stays.
    get().setWorkbenchFolders([MAIN, WT], WT);
    expect(shownKeys(get())).toEqual(["note:n1"]);
    get().openWorkbenchItem({ kind: "file", path: `${WT}/a.ts` });
    expect(shownKeys(get())).toEqual(["note:n1", `file:${WT}/a.ts`]);
    get().setWorkbenchFolders([MAIN, WT], MAIN);
    expect(shownKeys(get())).toEqual(["file:/repo/a.ts", "note:n1"]);
    expect(get().activeWorkbenchKey).toBe("note:n1");
  });

  it("a pinned folder stays while the shown session changes, and lets go when its worktree goes", () => {
    const { get } = setup();
    get().setWorkbenchFolders([MAIN, WT], MAIN);
    get().setWorkbenchPinnedFolder(WT);
    expect(currentWorkbenchFolder(get())).toBe(WT);
    get().setWorkbenchFolders([MAIN, WT, "/wt/other"], "/wt/other");
    expect(currentWorkbenchFolder(get())).toBe(WT);
    get().setWorkbenchFolders([MAIN], MAIN);
    expect(get().workbenchPinnedFolder).toBeNull();
    expect(currentWorkbenchFolder(get())).toBe(MAIN);
  });

  it("opening another folder's file takes the workbench there", () => {
    const { get } = setup();
    get().setWorkbenchFolders([MAIN, WT], MAIN);
    get().openWorkbenchItem({ kind: "file", path: `${WT}/b.ts` }, { preview: true });
    expect(currentWorkbenchFolder(get())).toBe(WT);
    expect(get().workbenchPinnedFolder).toBe(WT);
    expect(get().activeWorkbenchKey).toBe(`file:${WT}/b.ts`);
    // Following the session to the same folder needs no pin.
    get().setWorkbenchFolders([MAIN, WT], WT);
    expect(get().workbenchPinnedFolder).toBeNull();
  });

  it("a hidden folder's tab can't be selected", () => {
    const { get } = setup();
    get().setWorkbenchFolders([MAIN, WT], WT);
    get().openWorkbenchItem({ kind: "file", path: `${WT}/b.ts` });
    get().setWorkbenchPinnedFolder(MAIN);
    get().setActiveWorkbenchKey(`file:${WT}/b.ts`);
    expect(get().activeWorkbenchKey).toBeNull();
  });
});
