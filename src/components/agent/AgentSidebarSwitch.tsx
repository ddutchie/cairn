"use client";

/** The same switch heads both persistent sides of the global conversation rail. */
import { useShallow } from "zustand/react/shallow";
import { PanelRightClose } from "lucide-react";
import { useCairnStore } from "@/store";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { IconButton } from "@/components/ui/icon-button";
import { StatusDot } from "@/components/ui/status-dot";
import { useNeedsYou } from "@/hooks/useNeedsYou";
import { modKey } from "@/components/layout/sidebar-utils";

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
  const { side, showRail, toggleRail, chatHidden } = useCairnStore(useShallow((s) => ({
    side: s.sessionPresentation === "center" ? "chat" as const : s.railSide,
    showRail: s.showRail,
    toggleRail: s.toggleRail,
    chatHidden: s.hiddenViews.has("chat"),
  })));
  const activity = useAgentActivity();
  const status = agentActivityLabel(activity);

  return (
    <div className="flex items-center gap-1 flex-shrink-0">
      <IconButton
        label="Hide sidebar"
        shortcut={agentSidebarShortcut()}
        onClick={toggleRail}
      >
        <PanelRightClose size={12} />
      </IconButton>
      {!chatHidden && <SegmentedControl
        size="sm"
        className="h-8"
        ariaLabel="Sidebar shows"
        value={side}
        onChange={(next) => { if (next !== side) showRail(next); }}
        options={[
          { value: "chat", label: "Chat" },
          {
            value: "agent",
            label: "Agent",
            // Out of sight on the Chat side: say what the agent is doing.
            ariaLabel: side === "chat" && status ? `Agent, ${status}` : undefined,
            badge: side === "chat" ? <AgentActivityDot {...activity} /> : undefined,
          },
        ]}
      />}
    </div>
  );
}
