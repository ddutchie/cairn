import { beforeEach, describe, expect, it } from "vitest";
import { useCairnStore } from "@/store";
import { openRef, openRefHint } from "./open-ref";

const s = () => useCairnStore.getState();

beforeEach(() => {
  useCairnStore.setState({
    workbenchTabs: [], activeWorkbenchKey: null, agentWorkbenchTab: "git",
    activeView: "board", lastContentView: "board", activePreviewItem: null, activeContextPanel: null,
    sessionPresentation: "drawer", agentReturnView: null,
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

  it("says what a click will do", () => {
    expect(openRefHint({ type: "note" }, "agent")).toBe("Preview here");
    expect(openRefHint({ type: "task" }, "chat")).toBe("Open in Board");
  });
});
