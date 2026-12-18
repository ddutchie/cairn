"use client";

/**
 * SessionPane — the chat drawer's content: the chat panel with its header
 * (thread menu, new thread, pop-out, expand/collapse).
 *
 * Coding sessions and external agents' terminals live in the Agent view
 * (`AgentSessionHost`), not here. The chat panel stays mounted (hidden) while
 * the chat is popped out, so replies keep reaching this window's store.
 */

import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { useShallow } from "zustand/react/shallow";
import { Plus, MessageSquarePlus, Code2, ExternalLink, ArrowLeftFromLine, Maximize2, Minimize2, MoreHorizontal, ChevronRight } from "lucide-react";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import { IconButton } from "@/components/ui/icon-button";
import { modKey } from "@/components/layout/sidebar-utils";
import { chatClient } from "@/lib/ipc/chat";
import { hasElectron } from "@/lib/ipc/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown";
import { ChatPanel } from "@/components/chat/chat-panel";
import { useAgentSessionActions } from "./useAgentSessionActions";
import { SessionBrowser } from "./SessionBrowser";
import { ChatForkLink } from "./SessionLinks";
import { useResizeObserver } from "@/lib/viz/hooks";
import { handlePoppedIn, handlePoppedOutClosed, popOutSession, requestPopIn } from "./session-popout";
import { AgentSidebarSwitch } from "./AgentSidebarSwitch";

interface SessionPaneProps {
  isRightPanel?: boolean;
  /** Shown as the Agent view's sidebar (its Chat side): the Agent | Chat switch replaces "Collapse panel". */
  inAgentSidebar?: boolean;
  chatPrefill?: { text: string; autoSend?: boolean } | null;
  onPrefillConsumed?: () => void;
}

export function SessionPane({ isRightPanel = false, inAgentSidebar = false, chatPrefill = null, onPrefillConsumed }: SessionPaneProps = {}) {
  const {
    openSession,
    activeProjectId,
    toggleChat,
    chatOpen,
    projects,
    poppedOutSessionId,
    setView,
    lastContentView,
    activeChatThreadId,
  } = useCairnStore(useShallow((s) => ({
    openSession: s.openSession,
    activeProjectId: s.activeProjectId,
    toggleChat: s.toggleChat,
    chatOpen: s.chatOpen,
    projects: s.projects,
    poppedOutSessionId: s.poppedOutSessionId,
    setView: s.setView,
    lastContentView: s.lastContentView,
    activeChatThreadId: s.activeChatThreadId,
  })));
  // Only a popped-out chat thread hides the chat here; a popped-out coding
  // session shows its placeholder in the Agent view.
  const chatPoppedOut = poppedOutSessionId?.startsWith("chat-") ?? false;

  const hasCodeDirectory = !!projects.find((p) => p.id === activeProjectId)?.codeDirectory;

  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [mod] = useState(() => modKey());
  const headerRef = useRef<HTMLDivElement>(null);
  const [headerOverflows, setHeaderOverflows] = useState(false);

  const createNewThread = useCairnStore((s) => s.createNewThread);
  const activeWorkspaceId = useCairnStore((s) => s.activeWorkspaceId);
  const { handleNewSession } = useAgentSessionActions();
  const fetchCodingSessionHistoryForProjects = useCairnStore((s) => s.fetchCodingSessionHistoryForProjects);

  // Load the workspace's coding-session history once per project set, for the
  // session menus here, in the sidebar and in the Agent view.
  const projectIdsKey = useMemo(() => {
    if (!activeWorkspaceId) return "";
    return projects
      .filter((p) => p.workspaceId === activeWorkspaceId)
      .map((p) => p.id)
      .sort()
      .join(",");
  }, [projects, activeWorkspaceId]);
  const prevProjectIdsKeyRef = useRef<string>("");
  useEffect(() => {
    if (!activeWorkspaceId) return;
    if (projectIdsKey === prevProjectIdsKeyRef.current) return;
    prevProjectIdsKeyRef.current = projectIdsKey;
    const ids = projectIdsKey ? projectIdsKey.split(",") : [];
    if (ids.length === 0) return;
    void fetchCodingSessionHistoryForProjects(ids);
  }, [activeWorkspaceId, fetchCodingSessionHistoryForProjects, projectIdsKey]);

  function handleNewChatThread() {
    if (!activeWorkspaceId) return;
    setNewMenuOpen(false);
    const thread = createNewThread(activeWorkspaceId, activeProjectId ?? undefined);
    openSession(thread.id, "chat", "drawer");
  }

  async function handleNewAgentSession() {
    setNewMenuOpen(false);
    // Opens in the Agent view (coding sessions live there).
    await handleNewSession();
  }

  // Collapse to hamburger when the panel is narrow (<360) — a scrollWidth
  // check flickers when we hide content, so use a width threshold.
  useResizeObserver(headerRef, (el) => setHeaderOverflows(el.clientWidth < 360), [chatOpen]);

  // ── Pop-out session ─────────────────────────────────────────────────────────────
  const handlePopOut = useCallback(() => { void popOutSession("chat"); }, []);
  const handlePopIn = requestPopIn;

  const handleClosePanel = useCallback(() => {
    if (!isRightPanel) {
      // Center mode is visible independently of chatOpen. setView() restores
      // the drawer presentation (see the ui slice), then close the drawer only
      // when it is open; this prevents "Close panel" from leaving the centered
      // session on screen or opening a drawer that was never open.
      setView(lastContentView);
      if (chatOpen) toggleChat();
      return;
    }
    toggleChat();
  }, [chatOpen, isRightPanel, lastContentView, setView, toggleChat]);

  // Listen for pop-in final state from the main process
  useEffect(() => {
    if (!hasElectron()) return;
    const unsub = chatClient.onChatPoppedIn(handlePoppedIn);
    return () => { unsub(); };
  }, []);

  // Pop-out window closed unexpectedly (e.g. Cmd+W)
  useEffect(() => {
    if (!hasElectron()) return;
    const unsub = chatClient.onChatPoppedOutClosed(handlePoppedOutClosed);
    return () => { unsub(); };
  }, []);


  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Tab bar — instrument header, matches rail grammar */}
      <div ref={headerRef} className="flex items-center h-11 px-1.5 gap-1.5 border-b border-[var(--border)] overflow-visible relative z-20 flex-shrink-0 bg-[var(--surface)] shadow-[inset_0_1px_0_color-mix(in_srgb,white_4%,transparent)] min-w-0 flex-nowrap">
        {inAgentSidebar && <AgentSidebarSwitch />}
        {/* Session switcher — flexes so + never gets pushed off (outer must be overflow-visible so dropdown isn't clipped) */}
        <div className="flex-1 min-w-0 max-w-[220px] overflow-visible">
          <SessionBrowser variant="dropdown" kinds={["chat"]} />
        </div>
        {/* New chat thread / agent session menu */}
        <div className="flex-shrink-0 ml-auto">
          <DropdownMenu open={newMenuOpen} onOpenChange={setNewMenuOpen}>
            <DropdownMenuTrigger asChild>
              <IconButton id="unified-new-btn" label="New chat or agent session" variant="outline" active={newMenuOpen} tooltipDisabled={newMenuOpen}>
                <Plus size={12} strokeWidth={1.75} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem id="new-chat-thread-btn" onSelect={handleNewChatThread} className="items-start py-2">
                <MessageSquarePlus size={13} className="mt-0.5 flex-shrink-0 text-[var(--accent)]" />
                <span>
                  <span className="block font-medium text-[var(--text-primary)]">New chat thread</span>
                  <span className="block text-2xs text-[var(--text-tertiary)]">Start a fresh AI conversation</span>
                </span>
              </DropdownMenuItem>
              {hasCodeDirectory && (
                <DropdownMenuItem id="new-agent-session-btn" onSelect={() => void handleNewAgentSession()} className="items-start py-2">
                  <Code2 size={13} className="mt-0.5 flex-shrink-0 text-[var(--accent)]" />
                  <span>
                    <span className="block font-medium text-[var(--text-primary)]">New agent session</span>
                    <span className="block text-2xs text-[var(--text-tertiary)]">Cairn Agent coding session</span>
                  </span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Header Actions — pop out + expand, collapse to hamburger when clipped */}
        <div className={cn("flex items-center gap-1 shrink-0", headerOverflows && "hidden")}>
          {!chatPoppedOut && (
            <IconButton label="Pop out session window" onClick={handlePopOut}>
              <ExternalLink size={12} />
            </IconButton>
          )}

          {isRightPanel ? (
            <IconButton
              label="Expand to central view"
              // setView("chat") also flips the presentation to center (single
              // store update — no intermediate drawer/center flash).
              onClick={() => setView("chat")}
            >
              <Maximize2 size={12} />
            </IconButton>
          ) : (
            <IconButton
              label="Collapse to sidebar"
              shortcut={`${mod}/`}
              // setView() back to the content view also restores the drawer
              // presentation — one update, no stuck-overlay state.
              onClick={() => setView(lastContentView)}
            >
              <Minimize2 size={12} />
            </IconButton>
          )}
        </div>

        {headerOverflows && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label="More actions" variant="outline">
                <MoreHorizontal size={12} />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              {!chatPoppedOut && (
                <DropdownMenuItem onClick={handlePopOut} className="flex items-center gap-2 text-xs">
                  <ExternalLink size={12} /> Pop out session
                </DropdownMenuItem>
              )}
              {isRightPanel ? (
                <DropdownMenuItem onClick={() => setView("chat")} className="flex items-center gap-2 text-xs">
                  <Maximize2 size={12} /> Expand to center
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onClick={() => setView(lastContentView)} className="flex items-center gap-2 text-xs">
                  <Minimize2 size={12} /> Collapse to sidebar
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        {!inAgentSidebar && (
          <IconButton label="Collapse panel" shortcut={`${mod}/`} variant="outline" onClick={handleClosePanel}>
            <ChevronRight size={12} />
          </IconButton>
        )}
      </div>

      {/* Chat content. The panel stays mounted (hidden) while popped out: it
          saves each chat turn into this window's store, so a reply that
          finishes while the thread is in the pop-out is not lost here. */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[var(--background)]">
        {chatPoppedOut && (
          <div className="flex flex-col items-center justify-center flex-1 gap-2 text-center px-6">
            <ExternalLink size={20} className="text-[var(--text-tertiary)]" />
            <p className="text-xs text-[var(--text-secondary)]">Session is in a pop-out window</p>
            <button
              onClick={handlePopIn}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs text-[var(--text-primary)] bg-[var(--surface-3)] hover:bg-[var(--surface-4)] transition-colors"
            >
              <ArrowLeftFromLine size={11} />
              Pop in
            </button>
          </div>
        )}
        <div
          className={chatPoppedOut ? "hidden" : "flex flex-1 flex-col min-h-0 overflow-hidden"}
          aria-hidden={chatPoppedOut || undefined}
          {...(chatPoppedOut ? ({ inert: true } as unknown as React.HTMLAttributes<HTMLDivElement>) : {})}
        >
          <ChatForkLink threadId={activeChatThreadId} />
          <ChatPanel prefill={chatPrefill} onPrefillConsumed={onPrefillConsumed} />
        </div>
      </div>
    </div>
  );
}
