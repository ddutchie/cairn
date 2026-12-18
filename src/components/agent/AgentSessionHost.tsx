"use client";

/**
 * AgentSessionHost — the Agent view's session column: Cairn coding sessions
 * and external CLI agents (pty), each a tab. Moved here from the chat drawer,
 * which now only shows chat.
 *
 * Which tab shows is `activeAgentTab`: an external agent's id shows its
 * terminal; anything else shows the project's coding session
 * (`activeCodingSessionId`) or the empty state.
 */

import { useCallback, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { ArrowLeftFromLine, Bot, Code2, ExternalLink, Focus, Plus, TerminalSquare } from "lucide-react";
import { requestAgentComposer } from "./editor-registry";
import { SessionWorktreeBar } from "./SessionWorktreeBar";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown";
import { agentClient } from "@/lib/ipc/agent";
import { AgentChatPane } from "./AgentChatPane";
import { AgentEmptyState } from "./AgentEmptyState";
import { SessionBrowser } from "./SessionBrowser";
import { AgentBackLink, AgentForkOrigin } from "./SessionLinks";
import { SessionMount } from "./SessionMount";
import { SpawnAgentModal } from "./SpawnAgentModal";
import { TerminalManager } from "./TerminalManager";
import { TerminalTab } from "./TerminalTab";
import { useAgentSessionActions } from "./useAgentSessionActions";
import { popOutSession, requestPopIn } from "./session-popout";
import { AgentSidebarSwitch } from "./AgentSidebarSwitch";

function sanitizeAriaId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, "_");
}

const CODING_TAB_ID = "agent-host-tab-coding";
const CODING_PANEL_ID = "agent-host-panel-coding";

export function AgentSessionHost({ visible }: { visible: boolean }) {
  const {
    terminalSessions,
    activeAgentTab,
    activeCodingSessionId,
    activeProjectId,
    projects,
    poppedOutSessionId,
    setActiveAgentTab,
    removeTerminalSession,
    focusMode,
    toggleAgentFocusMode,
  } = useCairnStore(useShallow((s) => ({
    terminalSessions: s.terminalSessions,
    activeAgentTab: s.activeAgentTab,
    activeCodingSessionId: s.activeCodingSessionId,
    activeProjectId: s.activeProjectId,
    projects: s.projects,
    poppedOutSessionId: s.poppedOutSessionId,
    setActiveAgentTab: s.setActiveAgentTab,
    removeTerminalSession: s.removeTerminalSession,
    focusMode: s.agentFocusMode,
    toggleAgentFocusMode: s.toggleAgentFocusMode,
  })));
  const { handleNewSession } = useAgentSessionActions();
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [spawnOpen, setSpawnOpen] = useState(false);

  const hasCodeDirectory = !!projects.find((p) => p.id === activeProjectId)?.codeDirectory;
  const ptySessions = terminalSessions.filter((t) => t.sessionType === "pty");
  // Only this project's session: another project's stays loaded (and keeps
  // receiving output) but is not shown here.
  const persistentSession = terminalSessions.find((t) =>
    t.sessionId === activeCodingSessionId && t.sessionType === "coding" && t.role !== "automation-dev" && t.projectId === activeProjectId);
  const ptyActive = ptySessions.some((t) => t.sessionId === activeAgentTab);
  const codingTabActive = !ptyActive;

  // Each coding session keeps its own pane once shown, hidden when another is
  // selected, so switching back is instant and keeps scroll position. Output is
  // written to the store by coding-session-sync, not by the pane.
  const [shownIds, setShownIds] = useState<string[]>([]);
  const activeCodingId = persistentSession?.sessionId;
  // Adjusting state during render (React's "derive from props" pattern), so the
  // current session is mounted on the very first render.
  if (activeCodingId && !shownIds.includes(activeCodingId)) {
    setShownIds([...shownIds, activeCodingId]);
  }
  const mountedSessions = terminalSessions.filter((t) =>
    t.sessionType === "coding" && t.role !== "automation-dev" && (t.sessionId === activeCodingId || shownIds.includes(t.sessionId)));

  const handleCloseTerminal = useCallback((sessionId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    TerminalManager.delete(sessionId);
    removeTerminalSession(sessionId);
    agentClient.kill(sessionId).catch(console.error);
  }, [removeTerminalSession]);

  const codingTabLabel = persistentSession
    ? (persistentSession.taskTitle !== "Ad-hoc session" ? persistentSession.taskTitle : "Cairn Agent")
    : "Cairn Agent";

  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--surface)]" data-testid="agent-session-host">
      <div className="flex items-center h-11 px-1.5 gap-1.5 border-b border-[var(--border)] flex-shrink-0 min-w-0 relative z-20">
        <AgentSidebarSwitch />
        <AgentBackLink />
        <div className="flex-1 min-w-0 max-w-[220px] overflow-visible">
          <SessionBrowser variant="dropdown" kinds={["coding"]} />
        </div>
        <div
          role="tablist"
          aria-orientation="horizontal"
          aria-label="Agent sessions"
          className="flex items-center gap-1 min-w-0 flex-1 h-full overflow-x-auto overflow-y-hidden py-1 [scrollbar-width:thin]"
        >
          <div role="presentation" className="flex items-center h-full flex-shrink-0">
            <button
              type="button"
              role="tab"
              id={CODING_TAB_ID}
              aria-selected={codingTabActive}
              aria-controls={CODING_PANEL_ID}
              onClick={() => setActiveAgentTab(null)}
              className={cn(
                "flex items-center gap-1.5 px-2 h-7 rounded-md text-xs max-w-[160px] transition-colors",
                codingTabActive
                  ? "text-[var(--text-primary)] bg-[var(--surface-3)]"
                  : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-2)]",
              )}
            >
              <Bot size={12} className="flex-shrink-0 text-[var(--accent)]" />
              <span className="truncate">{codingTabLabel}</span>
            </button>
          </div>
          {ptySessions.map((session) => (
            <TerminalTab
              key={session.sessionId}
              session={session}
              isActive={session.sessionId === activeAgentTab}
              onActivate={() => setActiveAgentTab(session.sessionId)}
              onClose={(e) => handleCloseTerminal(session.sessionId, e)}
            />
          ))}
        </div>

        <DropdownMenu open={newMenuOpen} onOpenChange={setNewMenuOpen}>
          <DropdownMenuTrigger asChild>
            <IconButton label="New agent session" variant="outline" active={newMenuOpen} tooltipDisabled={newMenuOpen} disabled={!hasCodeDirectory}>
              <Plus size={12} strokeWidth={1.75} />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={() => { setNewMenuOpen(false); void handleNewSession(); }} className="items-start py-2">
              <Code2 size={13} className="mt-0.5 flex-shrink-0 text-[var(--accent)]" />
              <span>
                <span className="block font-medium text-[var(--text-primary)]">New agent session</span>
                <span className="block text-2xs text-[var(--text-tertiary)]">Cairn Agent coding session</span>
              </span>
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setNewMenuOpen(false); setSpawnOpen(true); }} className="items-start py-2">
              <TerminalSquare size={13} className="mt-0.5 flex-shrink-0 text-[var(--accent)]" />
              <span>
                <span className="block font-medium text-[var(--text-primary)]">External agent…</span>
                <span className="block text-2xs text-[var(--text-tertiary)]">Run a CLI agent in a terminal tab</span>
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        {hasCodeDirectory && (
          <IconButton
            label="Focus mode"
            tooltip={focusMode ? "Leave focus mode" : "Focus mode: hide the tree and shell, conversation in a readable column"}
            pressed={focusMode}
            onClick={() => {
              // Focus stays on this button; if it was in the tree or shell that are about to hide, move it to the composer.
              const hiding = !focusMode && !!document.activeElement?.closest("[data-agent-hideable]");
              toggleAgentFocusMode();
              if (hiding) requestAgentComposer();
            }}
          >
            <Focus size={12} />
          </IconButton>
        )}

        {codingTabActive && persistentSession && poppedOutSessionId !== persistentSession.sessionId && (
          <IconButton label="Pop out session window" onClick={() => void popOutSession({ codingSessionId: persistentSession.sessionId })}>
            <ExternalLink size={12} />
          </IconButton>
        )}
      </div>

      <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
        {mountedSessions.map((session) => {
          const current = session.sessionId === activeCodingId;
          const shown = current && codingTabActive;
          const poppedOut = poppedOutSessionId === session.sessionId;
          return (
            <div
              key={session.sessionId}
              role="tabpanel"
              id={current ? CODING_PANEL_ID : undefined}
              aria-labelledby={current ? CODING_TAB_ID : undefined}
              hidden={!shown}
              {...(!shown ? ({ inert: true } as unknown as React.HTMLAttributes<HTMLDivElement>) : {})}
              className={shown ? "flex flex-col flex-1 min-h-0 overflow-hidden" : "hidden"}
            >
              {poppedOut ? (
                <div className="flex flex-col items-center justify-center flex-1 gap-2 text-center px-6">
                  <ExternalLink size={20} className="text-[var(--text-tertiary)]" />
                  <p className="text-xs text-[var(--text-secondary)]">Session is in a pop-out window</p>
                  <button onClick={requestPopIn} className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs text-[var(--text-primary)] bg-[var(--surface-3)] hover:bg-[var(--surface-4)] transition-colors">
                    <ArrowLeftFromLine size={11} /> Pop in
                  </button>
                </div>
              ) : (
                <>
                  <AgentForkOrigin sessionId={session.sessionId} />
                  <SessionWorktreeBar session={session} />
                  <AgentChatPane session={session} isActive={shown && visible} />
                </>
              )}
            </div>
          );
        })}
        {!persistentSession && codingTabActive && (
          <div role="tabpanel" id={CODING_PANEL_ID} aria-labelledby={CODING_TAB_ID} className="flex-1 min-h-0 overflow-hidden">
            <AgentEmptyState />
          </div>
        )}

        {ptySessions.map((session) => {
          const tabId = `tab-${sanitizeAriaId(session.sessionId)}`;
          const panelId = `panel-${sanitizeAriaId(session.sessionId)}`;
          const isActive = session.sessionId === activeAgentTab;
          return (
            <div
              key={session.sessionId}
              role="tabpanel"
              id={panelId}
              aria-labelledby={tabId}
              hidden={!isActive}
              className={cn("flex-1 min-h-0 flex flex-col overflow-hidden", !isActive && "hidden")}
            >
              <SessionMount session={session} isActive={isActive && visible} />
            </div>
          );
        })}
      </div>
      <SpawnAgentModal open={spawnOpen} onClose={() => setSpawnOpen(false)} />
    </div>
  );
}
