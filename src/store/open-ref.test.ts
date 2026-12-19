import { beforeEach, describe, expect, it } from "vitest";
import { useCairnStore } from "@/store";
import { openRef, openRefHint } from "./open-ref";

const s = () => useCairnStore.getState();

beforeEach(() => {
  useCairnStore.setState({
    workbenchTabs: [], activeWorkbenchKey: null, agentWorkbenchTab: "git",
    activeView: "board", lastContentView: "board", activePreviewItem: null, activeContextPanel: null,
    sessionPresentation: "drawer", agentReturnView: null, railOpen: false, agentFocusMode: false,
  });
});

describe("openRef", () => {
  it("from the agent pane, opens a preview tab beside the session", () => {
    useCairnStore.setState({ activeView: "agent", lastContentView: "agent" });
    openRef({ type: "note", id: "n1" }, "agent");
    openRef({ type: "task", id: "t1" }, "agent");
    expect(s().workbenchTabs).toEqual([{ key: "task:t1", item: { kind: "task", id: "t1" }, preview: true }]);
    expect(s().agentWorkbenchTab).toBe("editor");
    expect(s().activeView).toBe("agent");
  });

  it("from the agent pane elsewhere (a pop-in), goes to the Agent view with a way back", () => {
    openRef({ type: "file", path: "/repo/a.ts" }, "agent");
    expect(s().activeView).toBe("agent");
    expect(s().agentReturnView).toBe("board");
  });

  it("from the centred chat, uses its preview pane", () => {
    useCairnStore.setState({ activeView: "chat", sessionPresentation: "center" });
    openRef({ type: "task", id: "t1" }, "chat");
    expect(s().activePreviewItem).toEqual({ type: "task", id: "t1" });
    expect(s().workbenchTabs).toEqual([]);
  });

  it("from the chat drawer, goes to the item's own view", () => {
    openRef({ type: "note", id: "n1" }, "chat");
    expect(s().activeView).toBe("notes");
    expect(s().workbenchTabs).toEqual([]);
  });

  it.each(["file", "diff"] as const)("previews a %s in centered Chat and focused Agent", (type) => {
    const target = { type, path: "/repo/file.ts" };
    s().setView("chat");
    openRef(target, "chat");
    expect(s().activeContextPanel).toEqual(target);
    expect(s().activeView).toBe("chat");
    s().showRail("agent");
    s().toggleAgentFocusMode();
    openRef(target, "agent");
    expect(s().activeContextPanel).toEqual(target);
    expect(s().activeView).toBe("board");
    expect(s().workbenchTabs).toEqual([]);
  });

  it("an Agent preview reads the session's worktree, and goes when another session is shown", () => {
    useCairnStore.setState({
      activeCodingSessionId: "s1",
      codingSessionHistory: [{ id: "s1", projectId: "p1", worktree: { path: "/wt/s1" } }] as never,
    });
    s().showRail("agent");
    s().toggleAgentFocusMode();
    openRef({ type: "diff", path: "src/a.ts" }, "agent");
    expect(s().activeContextPanel).toEqual({ type: "diff", path: "src/a.ts", origin: { sessionId: "s1", root: "/wt/s1" } });
    s().setActiveCodingSession("s1");
    expect(s().activeContextPanel).not.toBeNull();
    s().setActiveCodingSession("s2");
    expect(s().activeContextPanel).toBeNull();
  });

  it("opens a diff in the workbench folder that holds it", () => {
    useCairnStore.setState({ workbenchFolders: ["/repo", "/wt/s1"], workbenchFollowFolder: "/repo", workbenchPinnedFolder: null });
    s().showInAgentWorkbench({ type: "diff", path: "/wt/s1/src/a.ts" });
    expect(s().workbenchPinnedFolder).toBe("/wt/s1");
    expect(s().agentWorkbenchTab).toBe("diff");
  });

  it("says what a click will do", () => {
    expect(openRefHint({ type: "note" }, "agent")).toBe("Open in Notes");
    expect(openRefHint({ type: "task" }, "chat")).toBe("Open in Board");
  });
});

describe("openRef across projects", () => {
  it("opens another project's note in place, without switching project or view", async () => {
    const { useOtherProjectItem } = await import("./other-project-item");
    useCairnStore.setState({
      activeProjectId: "p1", activeView: "chat",
      notes: [{ id: "n1", projectId: "p2", title: "Elsewhere" }, { id: "n2", projectId: "p1", title: "Here" }] as never,
    });
    openRef({ type: "note", id: "n1", heading: "Intro" }, "chat");
    expect(useOtherProjectItem.getState().item).toEqual({ type: "note", id: "n1", heading: "Intro" });
    expect(s().activeProjectId).toBe("p1");
    expect(s().activeView).toBe("chat");
    expect(s().activePreviewItem).toBeNull();
    useOtherProjectItem.getState().close();
    openRef({ type: "note", id: "n2" }, "chat");
    expect(useOtherProjectItem.getState().item).toBeNull();
    expect(s().activePreviewItem).toEqual({ type: "note", id: "n2" });
  });
});
