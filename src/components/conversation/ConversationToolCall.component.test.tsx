import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConversationToolCall } from "./ConversationToolCall";
import type { ConversationToolCall as ToolCall } from "@/lib/conversation/message";
import type { ConnectorMeta } from "@/components/shared/ConnectorToolCard";

/**
 * Connector (MCP / HTTP service) tool calls in the transcript: the approval
 * card names the connector and the action instead of "Used" + a bare "{}",
 * and a settled `skill` call uses the standard chip like every other tool.
 */

const connectors: Record<string, ConnectorMeta> = {
  "mcp__atl1__": { name: "atlassian", kind: "mcp", label: "Confluence", brandColor: "#1868DB" },
};

function call(over: Partial<ToolCall>): ToolCall {
  return { name: "tool", label: "tool", ok: true, callId: "c1", ...over };
}

describe("connector approval card", () => {
  it("shows the connector, the action and its arguments", () => {
    render(<ConversationToolCall
      sessionId="s1"
      connectors={connectors}
      toolCall={call({ name: "mcp__atl1__createConfluencePage", args: { spaceId: "42", title: "Q3 plan" }, confirmRequired: true })}
    />);
    expect(screen.getByTestId("approval-connector").textContent).toBe("Confluence via MCP");
    // The connector's own name is dropped from the action ("Create confluence page").
    expect(screen.getByTestId("approval-title").textContent).toBe("Create page Q3 plan");
    expect(screen.getByText("Arguments")).toBeTruthy();
    expect(screen.queryByTestId("approval-preview")).toBeNull();
  });

  it("says 'No arguments' instead of rendering {}", () => {
    const { container } = render(<ConversationToolCall
      sessionId="s1"
      connectors={connectors}
      toolCall={call({ name: "mcp__atl1__getAccessibleAtlassianResources", args: {}, confirmRequired: true })}
    />);
    expect(screen.getByTestId("approval-no-args")).toBeTruthy();
    expect(container.textContent).not.toContain("{}");
  });

  it("drops the {} preview for an argument-less call from an unknown connector", () => {
    const { container } = render(<ConversationToolCall
      sessionId="s1"
      toolCall={call({ name: "mcp__zzz__ping", args: {}, confirmRequired: true })}
    />);
    expect(screen.getByTestId("approval-title").textContent).toBe("Ping");
    expect(container.textContent).not.toContain("{}");
  });
});

describe("docked approval origin", () => {
  it("names the subagent that raised the ask", () => {
    render(<ConversationToolCall
      sessionId="s1"
      subagentId="child-1234abcd"
      toolCall={call({ name: "bash", args: { command: "ls" }, confirmRequired: true })}
    />);
    expect(screen.getByTestId("approval-subagent").textContent).toContain("child-12");
  });

  it("leaves the parent's own ask unlabelled", () => {
    render(<ConversationToolCall
      sessionId="s1"
      toolCall={call({ name: "bash", args: { command: "ls" }, confirmRequired: true })}
    />);
    expect(screen.queryByTestId("approval-subagent")).toBeNull();
  });
});

describe("skill chip", () => {
  it("renders a settled skill call as the standard tool chip", () => {
    const { container } = render(<ConversationToolCall
      toolCall={call({ name: "skill", args: { name: "pdf" }, output: "# PDF skill" })}
    />);
    expect(container.textContent).toContain("Loaded skill pdf");
    expect(container.querySelector("[data-tool='skill']")).toBeNull();
  });
});

describe("opened tool cards survive a remount", () => {
  // The transcript is virtualised and rebuilds rows mid-turn, so a card can unmount and mount again.
  it("keeps a connector card open", () => {
    const tc = call({ callId: "remount-connector", name: "mcp__atl1__getPage", args: { id: "1" }, output: "{\"title\":\"Q3\"}" });
    const first = render(<TooltipProvider><ConversationToolCall sessionId="s1" connectors={connectors} toolCall={tc} /></TooltipProvider>);
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("true");
    first.unmount();
    render(<TooltipProvider><ConversationToolCall sessionId="s1" connectors={connectors} toolCall={tc} /></TooltipProvider>);
    expect(screen.getByRole("button").getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps a generic tool chip open, and closes it when the user closes it", () => {
    const tc = call({ callId: "remount-generic", name: "bash", args: { command: "ls" }, output: "a.txt" });
    const first = render(<ConversationToolCall sessionId="s1" toolCall={tc} />);
    expect(screen.queryByText("a.txt")).toBeNull();
    fireEvent.click(screen.getAllByRole("button")[0]);
    expect(screen.getByText("a.txt")).toBeTruthy();
    first.unmount();
    const second = render(<ConversationToolCall sessionId="s1" toolCall={tc} />);
    expect(screen.getByText("a.txt")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button")[0]);
    second.unmount();
    render(<ConversationToolCall sessionId="s1" toolCall={tc} />);
    expect(screen.queryByText("a.txt")).toBeNull();
  });

  it("starts collapsed for a call nobody has opened", () => {
    render(<ConversationToolCall sessionId="s1" toolCall={call({ callId: "never-opened", name: "bash", args: { command: "ls" }, output: "b.txt" })} />);
    expect(screen.queryByText("b.txt")).toBeNull();
  });
});

describe("failed call", () => {
  it("opens to show the error when there is no output", () => {
    render(<ConversationToolCall sessionId="s1" toolCall={call({ name: "bash", ok: false, error: "Permission denied" })} />);
    expect(screen.queryByText("Permission denied")).toBeNull();
    fireEvent.click(screen.getByRole("button"));
    expect(screen.getByText("Permission denied")).toBeTruthy();
  });

  it("shows a connector call's error in its card", () => {
    render(<TooltipProvider><ConversationToolCall sessionId="s1" connectors={connectors} toolCall={call({ callId: "failed-connector", name: "mcp__atl1__createConfluencePage", ok: false, error: "Space not found" })} /></TooltipProvider>);
    fireEvent.click(screen.getByTestId("connector-tool-summary"));
    expect(screen.getByText("Space not found")).toBeTruthy();
  });
});

describe("tool card token estimate", () => {
  it("opens to show the estimate when the transcript kept no output", () => {
    render(<TooltipProvider><ConversationToolCall sessionId="s1" toolCall={call({ callId: "estimate-only", name: "read", args: { path: "a.ts" }, ok: true, output: undefined, resultTokens: 4_000 })} /></TooltipProvider>);
    expect(screen.queryByTestId("tool-token-estimate")).toBeNull();
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByTestId("tool-token-estimate").textContent).toContain("4K");
  });
});

describe("tool card call estimate", () => {
  it("uses the stored call estimate over the redacted arguments", () => {
    render(<TooltipProvider><ConversationToolCall sessionId="s1" toolCall={call({ callId: "call-estimate", name: "read", args: { token: "[redacted]" }, ok: true, output: undefined, resultTokens: 10, callTokens: 2_000 })} /></TooltipProvider>);
    fireEvent.click(screen.getByRole("button", { expanded: false }));
    expect(screen.getByTestId("tool-token-estimate").textContent).toContain("2K for the call");
  });
});

describe("file and diff links by surface", () => {
  it("opens the file in the Agent view's editor when shown in a coding session", async () => {
    const { useCairnStore } = await import("@/store");
    const { ConversationSurfaceContext } = await import("./conversation-surface");
    useCairnStore.setState({ workbenchTabs: [], activeWorkbenchKey: null, agentWorkbenchTab: "git", sessionPresentation: "drawer", activeContextPanel: null });
    render(<TooltipProvider><ConversationSurfaceContext.Provider value="agent">
      <ConversationToolCall sessionId="s1" toolCall={call({ name: "read", args: { path: "/repo/src/a.ts" }, output: "x" })} />
    </ConversationSurfaceContext.Provider></TooltipProvider>);
    fireEvent.click(screen.getByText("Open file"));
    const s = useCairnStore.getState();
    expect(s.workbenchTabs).toEqual([{ key: "file:/repo/src/a.ts", item: { kind: "file", path: "/repo/src/a.ts" }, preview: true }]);
    expect(s.activeWorkbenchKey).toBe("file:/repo/src/a.ts");
    expect(s.agentWorkbenchTab).toBe("editor");
    expect(s.sessionPresentation).toBe("drawer");
    expect(s.activeContextPanel).toBeNull();
  });

  it("opens the Diff tab on that file from a coding session", async () => {
    const { useCairnStore } = await import("@/store");
    const { ConversationSurfaceContext } = await import("./conversation-surface");
    useCairnStore.setState({ agentWorkbenchTab: "editor", agentDiffFocus: null });
    render(<TooltipProvider><ConversationSurfaceContext.Provider value="agent">
      <ConversationToolCall sessionId="s1" toolCall={call({ name: "edit", args: { path: "/repo/src/b.ts" }, output: "ok" })} />
    </ConversationSurfaceContext.Provider></TooltipProvider>);
    fireEvent.click(screen.getByText("View diff"));
    expect(useCairnStore.getState().agentWorkbenchTab).toBe("diff");
    expect(useCairnStore.getState().agentDiffFocus?.path).toBe("/repo/src/b.ts");
  });

  it("previews a file without leaving centered chat", async () => {
    const { useCairnStore } = await import("@/store");
    useCairnStore.setState({ activeView: "chat", sessionPresentation: "center", activeContextPanel: null });
    render(<TooltipProvider><ConversationToolCall sessionId="s1" toolCall={call({ name: "read", args: { path: "/repo/src/c.ts" }, output: "x" })} /></TooltipProvider>);
    fireEvent.click(screen.getByText("Open file"));
    expect(useCairnStore.getState().activeContextPanel).toEqual({ type: "file", path: "/repo/src/c.ts" });
    expect(useCairnStore.getState().sessionPresentation).toBe("center");
  });
});

describe("a compaction in the transcript", () => {
  const entry = (over: Partial<ToolCall>) => call({ name: "compaction", args: { tokensBefore: 96_000 }, ...over });

  it("is one closed line that opens to the summary", () => {
    render(<ConversationToolCall toolCall={entry({ output: "The vault word is MARIGOLD." })} />);
    const line = screen.getByRole("button", { name: "Earlier conversation summarised · was 96K tokens" });
    expect(line.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/MARIGOLD/)).toBeNull();
    fireEvent.click(line);
    expect(screen.getByText(/MARIGOLD/)).toBeTruthy();
  });

  it("says when it is being written and when none came of it", () => {
    const { rerender } = render(<ConversationToolCall toolCall={entry({ running: true })} />);
    expect(screen.getByText("Summarising earlier conversation…")).toBeTruthy();
    rerender(<ConversationToolCall toolCall={entry({ ok: false, error: "failed" })} />);
    expect(screen.getByText("Couldn't summarise the earlier conversation")).toBeTruthy();
  });
});
