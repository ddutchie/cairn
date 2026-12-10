import { beforeEach, describe, expect, it } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useCairnStore } from "@/store";
import { SessionTouched } from "./SessionTouched";

const s = () => useCairnStore.getState();

function setSession(toolCalls: unknown[]) {
  act(() => {
    useCairnStore.setState({
      activeProjectId: "p1",
      activeCodingSessionId: "s1",
      workbenchTabs: [], activeWorkbenchKey: null, agentWorkbenchTab: "touched",
      terminalSessions: [{
        sessionId: "s1", sessionType: "coding", projectId: "p1", cwd: "/repo", taskId: "s1", taskTitle: "S", agentId: "a", agentName: "A",
        status: "running", exitCode: null, spawnedAt: "",
        messages: [{ id: "m1", role: "assistant", content: "", timestamp: "", toolCalls }],
      } as never],
    });
  });
}

beforeEach(() => setSession([]));

describe("SessionTouched", () => {
  it("says when the session has changed nothing", () => {
    render(<SessionTouched />);
    expect(screen.getByText("Nothing changed yet")).toBeInTheDocument();
  });

  it("lists what the session changed and opens it beside the session", () => {
    setSession([
      { callId: "1", name: "edit", label: "edit", running: false, ok: true, args: { file_path: "src/a.ts" } },
      { callId: "2", name: "create_note", label: "n", running: false, ok: true, cairnRef: { type: "note", id: "n1", title: "Plan" } },
    ]);
    render(<SessionTouched />);
    const files = screen.getByRole("region", { name: "Files" });
    expect(within(files).getByText("src/a.ts")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Open Plan" }));
    expect(s().workbenchTabs).toEqual([{ key: "note:n1", item: { kind: "note", id: "n1" }, preview: true }]);
    expect(s().agentWorkbenchTab).toBe("editor");
    fireEvent.click(within(files).getByRole("button", { name: "View diff" }));
    expect(s().agentWorkbenchTab).toBe("diff");
    expect(s().agentDiffFocus?.path).toBe("/repo/src/a.ts");
  });
});
