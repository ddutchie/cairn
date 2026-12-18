"use client";

/**
 * AgentSidebarSwitch — the Agent view's right sidebar shows one thing at a
 * time: the agent sessions (`AgentSessionHost`) or the chat (the drawer, laid
 * over the same column). This "Agent | Chat" switch and the hide button sit at
 * the start of both headers, so the sidebar reads as one panel.
 *
 * The Chat side is the chat drawer being open: ⌘/ and every other way of
 * opening the chat land on it, and closing the chat goes back to Agent.
 */

import { useShallow } from "zustand/react/shallow";
import { PanelRightClose } from "lucide-react";
import { useCairnStore } from "@/store";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { IconButton } from "@/components/ui/icon-button";
import { StatusDot } from "@/components/ui/status-dot";
import { useNeedsYou } from "@/hooks/useNeedsYou";
import { modKey } from "@/components/layout/sidebar-utils";

export type AgentSidebarSide = "agent" | "chat";

/** ⌘⇧B on macOS, Ctrl+⇧B elsewhere. */
export function agentSidebarShortcut(): string {
  return `${modKey()}⇧B`;
}

/** What the agent is doing, for a dot when the agent side is out of sight. */
export function useAgentActivity(): { needsYou: number; running: number } {
  const asks = useNeedsYou();
  const running = useCairnStore((s) =>
    s.terminalSessions.filter((t) => t.sessionType === "coding" && t.role !== "automation-dev" && s.codingLive[t.sessionId]?.running).length);
  return { needsYou: new Set(asks.map((a) => a.sessionId)).size, running };
}

export function agentActivityLabel({ needsYou, running }: { needsYou: number; running: number }): string | undefined {
  if (needsYou > 0) return `${needsYou} need${needsYou === 1 ? "s" : ""} you`;
  if (running > 0) return `${running} running`;
  return undefined;
}

export function AgentActivityDot({ needsYou, running }: { needsYou: number; running: number }) {
  if (needsYou > 0) return <StatusDot color="var(--warning)" />;
  if (running > 0) return <StatusDot color="var(--accent)" pulse />;
  return null;
}

export function AgentSidebarSwitch() {
  const { side, focusMode, toggleChat, toggleAgentFocusMode, setAgentSidebarHidden } = useCairnStore(useShallow((s) => ({
    side: (s.chatOpen && s.sessionPresentation !== "center" ? "chat" : "agent") as AgentSidebarSide,
    focusMode: s.agentFocusMode,
    toggleChat: s.toggleChat,
    toggleAgentFocusMode: s.toggleAgentFocusMode,
    setAgentSidebarHidden: s.setAgentSidebarHidden,
  })));
  const activity = useAgentActivity();
  const status = agentActivityLabel(activity);

  function choose(next: AgentSidebarSide) {
    if (next === side) return;
    if (next === "chat") {
      // Focus mode is the agent's full-screen layout; the chat has its own (Expand).
      if (focusMode) toggleAgentFocusMode();
      toggleChat();
    } else {
      toggleChat();
    }
  }

  return (
    <div className="flex items-center gap-1 flex-shrink-0">
      <IconButton
        label="Hide sidebar"
        shortcut={agentSidebarShortcut()}
        onClick={() => setAgentSidebarHidden(true)}
      >
        <PanelRightClose size={12} />
      </IconButton>
      <SegmentedControl
        size="sm"
        ariaLabel="Sidebar shows"
        value={side}
        onChange={choose}
        options={[
          {
            value: "agent",
            label: "Agent",
            // Out of sight on the Chat side: say what the agent is doing.
            ariaLabel: side === "chat" && status ? `Agent, ${status}` : undefined,
            badge: side === "chat" ? <AgentActivityDot {...activity} /> : undefined,
          },
          { value: "chat", label: "Chat" },
        ]}
      />
    </div>
  );
}
