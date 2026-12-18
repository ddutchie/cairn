"use client";

/**
 * AgentView — the coding workspace: file tree, workbench (editor, diff, git,
 * architecture), bottom shell, and on the right the agent session column
 * (`AgentSessionHost`: Cairn coding sessions and external agents' terminals).
 *
 * Pane resizing is done via direct DOM style mutation (no React state during
 * drag) so the terminal reflows in the same event tick as the mouse move.
 * TerminalManager.fitAll() is called synchronously on every mousemove so
 * xterm cols/rows update with zero lag.
 */

import { useRef, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { currentWorkbenchFolder, selectVisibleWorkbenchTabs } from "@/store/slices/terminal-sessions";
import { checkoutPathOf, workbenchFolderList } from "@/lib/session-worktree";
import { folderOfPath } from "@/lib/workbench-tabs";
import { WorkbenchFolderSwitch, folderLabel } from "./WorkbenchFolderSwitch";
import { agentClient } from "@/lib/ipc/agent";
import { FileTree } from "./FileTree";
import { AgentEditor } from "./AgentEditor";
import { AgentBottomTerminal } from "./AgentBottomTerminal";
import { DiffViewer } from "./DiffViewer";
import { GitView } from "./GitView";
import { ArchitectureView } from "./ArchitectureView";
import { ArchitectureSidebar } from "./ArchitectureSidebar";
import { TerminalManager } from "./TerminalManager";
import { Bot, FolderOpen, FolderTree, PanelBottom, PanelRightOpen, Settings } from "lucide-react";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useResizeObserver } from "@/lib/viz/hooks";
import { AGENT_COMPOSER_FOCUS_EVENT } from "./editor-registry";
import { modKey } from "@/components/layout/sidebar-utils";
import { cn } from "@/lib/utils";
import { ProjectSettingsModal } from "./ProjectSettingsModal";
import { useResizableDivider } from "@/hooks/useResizableDivider";
import { IconButton } from "@/components/ui/icon-button";
import { storage } from "@/lib/storage";
import { AgentSessionHost } from "./AgentSessionHost";
import { SessionTouched, useShownSessionTouched } from "./SessionTouched";
import { touchedFilePaths } from "@/lib/conversation/session-touched";
import { AgentActivityDot, agentActivityLabel, agentSidebarShortcut, useAgentActivity } from "./AgentSidebarSwitch";
import { showAgentSide } from "@/store/coding-sessions";

const MIN_AGENT_PANE_WIDTH = 320;
const DEFAULT_AGENT_PANE_WIDTH = 440;
/** Below this view width the file tree folds away. */
const NARROW_VIEW_WIDTH = 960;
/** Below this view width the agent pane and the workbench take turns. */
const COMPACT_VIEW_WIDTH = 768;
/** The agent column's own width (not `--chat-panel-width`, which also sets the main column's margin). */
const AGENT_PANE_WIDTH_KEY = "agent-pane-width";

const MIN_TREE_WIDTH = 160;
const DEFAULT_TREE_WIDTH = 220;

const MIN_BOTTOM_HEIGHT = 80;
const MAX_BOTTOM_HEIGHT = 600;
const DEFAULT_BOTTOM_HEIGHT = 220;

export function AgentView() {
  const { activeProjectId, projects, updateProject, centreTab, setCentreTab, agentDiffFocus } = useCairnStore(useShallow((s) => ({
    activeProjectId: s.activeProjectId,
    projects: s.projects,
    updateProject: s.updateProject,
    // In the store so "Open file" / "View diff" in the session can switch it.
    centreTab: s.agentWorkbenchTab,
    setCentreTab: s.setAgentWorkbenchTab,
    agentDiffFocus: s.agentDiffFocus,
  })));
  const visible = useCairnStore((s) => s.lastContentView === "agent");
  const { shellCollapsed, focusMode: focusSetting, toggleAgentShell, officeOpen, activeWorkbenchKey } = useCairnStore(useShallow((s) => ({
    shellCollapsed: s.agentShellCollapsed,
    focusMode: s.agentFocusMode,
    toggleAgentShell: s.toggleAgentShell,
    // The Workspace's pixel skin reaches the agent pane too, as it does the chat drawer.
    officeOpen: s.officeOpen,
    activeWorkbenchKey: s.activeWorkbenchKey,
  })));
  // The right sidebar shows the agent sessions or the chat (the drawer, laid over
  // the agent column); it can be hidden to leave the workbench.
  const { sidebarHidden, setSidebarHidden, chatOverlay } = useCairnStore(useShallow((s) => ({
    sidebarHidden: s.agentSidebarHidden,
    setSidebarHidden: s.setAgentSidebarHidden,
    chatOverlay: s.chatOpen && s.sessionPresentation !== "center",
  })));
  const activity = useAgentActivity();

  // ── Narrow windows ─────────────────────────────────────────────────────────
  // Below NARROW_VIEW_WIDTH the file tree folds away first (a button brings it
  // back); below COMPACT_VIEW_WIDTH one pane shows at a time. The view never
  // gives way to the chat: the chat takes the agent column's place instead.
  const rootRef = useRef<HTMLDivElement>(null);
  const [viewWidth, setViewWidth] = useState(0);
  // 0 while hidden (display: none): keep the last real width.
  useResizeObserver(rootRef, (el) => { if (el.clientWidth > 0) setViewWidth(el.clientWidth); });
  // Only with a codebase: without one there is no workbench to switch to.
  const hasCodebase = !!projects.find((p) => p.id === activeProjectId)?.codeDirectory;
  const compact = hasCodebase && viewWidth > 0 && viewWidth < COMPACT_VIEW_WIDTH;
  const narrow = viewWidth > 0 && viewWidth < NARROW_VIEW_WIDTH;
  const [compactPane, setCompactPane] = useState<"agent" | "workbench">("agent");
  const [treeShownNarrow, setTreeShownNarrow] = useState(false);
  // Focus mode is a side-by-side layout; a compact view already shows one pane.
  const focusMode = focusSetting && !compact;
  const treeHidden = focusMode || (narrow && !treeShownNarrow);
  // ⌘L asks for the composer; opening something from the session shows the workbench.
  useEffect(() => {
    // ⌘L, a picked session or the focus button: the agent side of the sidebar comes forward.
    const onComposer = () => { setCompactPane("agent"); showAgentSide(); };
    window.addEventListener(AGENT_COMPOSER_FOCUS_EVENT, onComposer);
    return () => window.removeEventListener(AGENT_COMPOSER_FOCUS_EVENT, onComposer);
  }, []);
  const shownItem = `${activeWorkbenchKey ?? ""}|${centreTab}`;
  const lastShownItem = useRef(shownItem);
  useEffect(() => {
    if (lastShownItem.current === shownItem) return;
    lastShownItem.current = shownItem;
    queueMicrotask(() => setCompactPane("workbench"));
  }, [shownItem]);
  // Opening the chat (⌘/, a chat row, the switch) shows the sidebar on its Chat side:
  // unhide it, leave focus mode (the agent's full-screen layout), and in a compact
  // view show the sidebar rather than the workbench.
  const chatShownRef = useRef(chatOverlay);
  useEffect(() => {
    const opened = chatOverlay && !chatShownRef.current;
    chatShownRef.current = chatOverlay;
    if (!visible || !chatOverlay) return;
    const st = useCairnStore.getState();
    if (st.agentSidebarHidden) st.setAgentSidebarHidden(false);
    if (opened && st.agentFocusMode) st.toggleAgentFocusMode();
    if (opened) queueMicrotask(() => setCompactPane("agent"));
  }, [chatOverlay, visible]);
  // A compact view shows one pane at a time: hiding the sidebar there shows the workbench.
  useEffect(() => {
    if (!compact || !sidebarHidden) return;
    queueMicrotask(() => setCompactPane("workbench"));
    setSidebarHidden(false);
  }, [compact, sidebarHidden, setSidebarHidden]);
  // A project without a codebase still shows its coding sessions (read them,
  // keep talking to them); the column only hides when there is none.
  const hasProjectSession = useCairnStore((s) => s.terminalSessions.some((t) =>
    t.sessionType === "coding" && t.role !== "automation-dev" && t.projectId === s.activeProjectId && t.sessionId === s.activeCodingSessionId));
  // The structure panel only has something to show once a file is open; until
  // then the editor's own empty state says what to do.
  const hasOpenFile = useCairnStore((s) => selectVisibleWorkbenchTabs(s).some((t) => t.item.kind === "file"));
  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const codeDirectory = project?.codeDirectory ?? null;
  // What the shown session changed: the Touched tab's list, and the Diff tab's "This session".
  const { session: shownSession, items: touched } = useShownSessionTouched();
  const sessionPaths = useMemo(() => (shownSession ? touchedFilePaths(touched) : null), [shownSession, touched]);
  // ── Workbench folder ──────────────────────────────────────────────────────
  // The checkout or one of the project's session worktrees. It follows the shown session unless
  // a folder is pinned; the tree, editor tabs, Diff, Git and the shell all work in it.
  const shownWorktree = useCairnStore((s) => (shownSession ? s.codingSessionHistory.find((h) => h.id === shownSession.sessionId)?.worktree ?? null : null));
  const projectSessions = useCairnStore(useShallow((s) => s.codingSessionHistory.filter((h) => h.projectId === activeProjectId)));
  const folders = useMemo(() => (codeDirectory ? workbenchFolderList(codeDirectory, projectSessions) : []), [codeDirectory, projectSessions]);
  const folderKeys = useMemo(() => folders.map((f) => f.key), [folders]);
  const followFolder = codeDirectory ? (shownWorktree && folderKeys.includes(shownWorktree.path) ? shownWorktree.path : codeDirectory) : null;
  const setWorkbenchFolders = useCairnStore((s) => s.setWorkbenchFolders);
  const setPinnedFolder = useCairnStore((s) => s.setWorkbenchPinnedFolder);
  useEffect(() => { setWorkbenchFolders(folderKeys, followFolder); }, [setWorkbenchFolders, folderKeys, followFolder]);
  const { currentFolder, pinnedFolder, dirtyFiles } = useCairnStore(useShallow((s) => ({
    currentFolder: currentWorkbenchFolder(s),
    pinnedFolder: s.workbenchPinnedFolder,
    dirtyFiles: s.dirtyWorkbenchFiles,
  })));
  const folder = folders.find((f) => f.key === currentFolder) ?? folders[0] ?? null;
  const workDir = folder?.root ?? codeDirectory;
  const dirtyFolders = useMemo(() => new Set(dirtyFiles.map((p) => folderOfPath(p, folderKeys)).filter((k): k is string => !!k)), [dirtyFiles, folderKeys]);
  // The codebase index covers the checkout: a worktree file's symbols are looked up there.
  const indexPathOf = useMemo(() => (codeDirectory ? (path: string) => checkoutPathOf(path, folders, codeDirectory) ?? path : undefined), [folders, codeDirectory]);

  async function handlePickCodeDir() {
    if (!project) return;
    const picked = await agentClient.pickDirectory().catch(() => null);
    if (picked) updateProject(project.id, { codeDirectory: picked });
  }

  // Bottom terminal height lives in React state so AgentBottomTerminal re-renders with the new height
  const [bottomHeight, setBottomHeight] = useState(DEFAULT_BOTTOM_HEIGHT);
  const [projectSettingsOpen, setProjectSettingsOpen] = useState(false);

  // DOM refs for the resizable tree pane — mutated directly,
  // never stored in React state, so no re-render occurs during drag.
  const treePaneRef      = useRef<HTMLDivElement>(null);
  const agentPaneRef     = useRef<HTMLDivElement>(null);
  const agentDividerRef  = useRef<HTMLDivElement>(null);
  const leftDividerRef   = useRef<HTMLDivElement>(null);
  const bottomDividerRef = useRef<HTMLDivElement>(null);

  // The agent column keeps its width across restarts.
  useEffect(() => {
    if (agentPaneRef.current) agentPaneRef.current.style.width = `${storage.get<number>(AGENT_PANE_WIDTH_KEY) ?? DEFAULT_AGENT_PANE_WIDTH}px`;
  }, [codeDirectory, hasProjectSession]);
  useResizableDivider(agentDividerRef, {
    axis: "x",
    startSize: () => agentPaneRef.current?.offsetWidth ?? DEFAULT_AGENT_PANE_WIDTH,
    // Dragging left (negative delta) widens the column on the right.
    onMove: (delta, start) => {
      if (agentPaneRef.current) agentPaneRef.current.style.width = `${Math.max(MIN_AGENT_PANE_WIDTH, start - delta)}px`;
    },
    onEnd: () => {
      if (agentPaneRef.current) storage.set(AGENT_PANE_WIDTH_KEY, agentPaneRef.current.offsetWidth);
      TerminalManager.fitAll();
    },
  }, [codeDirectory, hasProjectSession]);

  // The chat is the sidebar's other side: the drawer lies exactly over the agent
  // column, so publish where that column sits. In focus mode, or with the
  // workbench shown in a compact view, there is no column to cover and the
  // drawer keeps its usual width (UnifiedChatPanel falls back when unset).
  const columnShown = !sidebarHidden && (!!codeDirectory || hasProjectSession);
  const sideBySide = columnShown && !(focusMode && codeDirectory) && !(compact && compactPane === "workbench");
  // The agent column under the chat: out of reach of keyboard and screen reader.
  const chatCoversColumn = visible && chatOverlay && sideBySide;
  useEffect(() => {
    const root = document.documentElement;
    const pane = agentPaneRef.current;
    const publish = () => {
      const left = pane?.getBoundingClientRect().left ?? 0;
      const width = sideBySide && left > 0 ? window.innerWidth - left : 0;
      if (width > 0) root.style.setProperty("--agent-pane-w", `${width}px`);
      else root.style.removeProperty("--agent-pane-w");
    };
    publish();
    const ro = new ResizeObserver(publish);
    if (pane) ro.observe(pane);
    window.addEventListener("resize", publish);
    return () => { ro.disconnect(); window.removeEventListener("resize", publish); root.style.removeProperty("--agent-pane-w"); };
  }, [sideBySide, codeDirectory, hasProjectSession, visible]);

  // Set initial widths once on mount via DOM (avoids a React render cycle)
  useEffect(() => {
    if (treePaneRef.current) treePaneRef.current.style.width = `${DEFAULT_TREE_WIDTH}px`;
    // Re-run when codeDirectory appears: the tree pane only mounts once a codebase
    // is connected, so an empty dep array would leave its width unset (the ref is
    // null at first mount when there's no codebase).
  }, [codeDirectory]);

  // ── Drag logic ─────────────────────────────────────────────────────────────
  // Re-attach when the codebase becomes available: the divider elements only
  // exist once `codeDirectory` is set (the no-codebase branch returns early).
  useResizableDivider(leftDividerRef, {
    axis: "x",
    startSize: () => treePaneRef.current?.offsetWidth ?? DEFAULT_TREE_WIDTH,
    onMove: (delta, start) => {
      if (treePaneRef.current) treePaneRef.current.style.width = `${Math.max(MIN_TREE_WIDTH, start + delta)}px`;
    },
    onEnd: () => TerminalManager.fitAll(),
  }, [codeDirectory]);
  useResizableDivider(bottomDividerRef, {
    axis: "y",
    // Read from the DOM so a drag starts from the rendered height, not stale state.
    startSize: () =>
      (bottomDividerRef.current?.nextElementSibling as HTMLElement | null)?.offsetHeight ?? DEFAULT_BOTTOM_HEIGHT,
    // Dragging up (negative delta) makes the bottom pane taller.
    onMove: (delta, start) => setBottomHeight(Math.min(MAX_BOTTOM_HEIGHT, Math.max(MIN_BOTTOM_HEIGHT, start - delta))),
    onEnd: () => TerminalManager.fitAll(),
  }, [codeDirectory]);

  // The agent column: a resize handle and the session host. Chat stays in the
  // drawer: this view never renders a SessionPane (that would mount ChatPanel twice).
  const agentColumn = (
    <>
      <div
        ref={agentDividerRef}
        className={cn(
          "group w-1.5 flex-shrink-0 cursor-col-resize bg-[var(--background)] flex justify-center hover:bg-[color-mix(in_srgb,var(--accent)_50%,transparent)] transition-colors",
          ((focusMode && codeDirectory) || compact || !columnShown) && "hidden",
        )}
        role="separator"
        aria-label="Resize agent sessions"
      >
        <div className="w-px h-full bg-[var(--border)] group-hover:bg-transparent transition-colors" />
      </div>
      <div
        ref={agentPaneRef}
        data-pixel={officeOpen ? "office" : undefined}
        className={cn(
          "flex-shrink-0 flex flex-col min-h-0 overflow-hidden max-w-[70%]",
          // Focus mode: the conversation takes the room, in a readable column (scales with the font size).
          focusMode && codeDirectory && "order-1 !w-auto flex-1 max-w-none items-center bg-[var(--surface)]",
          // Compact: the agent pane fills the view, or steps aside for the workbench.
          compact && (compactPane === "agent" ? "!w-auto flex-1 max-w-none" : "hidden"),
          // Hidden, not unmounted: sessions and terminals keep running.
          !columnShown && "hidden",
        )}
        aria-hidden={chatCoversColumn || undefined}
        {...(chatCoversColumn ? ({ inert: true } as unknown as React.HTMLAttributes<HTMLDivElement>) : {})}
      >
        <div className={cn("flex flex-col flex-1 min-h-0 w-full", focusMode && codeDirectory && "max-w-[52rem]")}>
          <AgentSessionHost visible={visible} />
        </div>
      </div>
    </>
  );

  // With the sidebar hidden: a button to bring it back, with a dot while the agent works or needs you.
  const activityLabel = agentActivityLabel(activity);
  const showSidebarButton = sidebarHidden && (!!codeDirectory || hasProjectSession) && (
    <IconButton
      label={activityLabel ? `Show sidebar (agent: ${activityLabel})` : "Show sidebar"}
      shortcut={agentSidebarShortcut()}
      onClick={() => setSidebarHidden(false)}
      className="relative size-auto p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
    >
      <PanelRightOpen size={14} />
      <span aria-hidden className="absolute -top-0.5 -right-0.5 flex"><AgentActivityDot {...activity} /></span>
    </IconButton>
  );

  // No codebase on this project: say so, and still show its coding session if it has one.
  if (!codeDirectory) {
    return (
      <div className="relative flex flex-1 min-h-0 overflow-hidden bg-[var(--background)]">
        <EmptyState
          icon={Bot}
          iconTone="accent"
          title="No codebase connected"
          description="This project has no code directory. Choose one to start coding sessions here. Chat works without one: open it from the sidebar."
          action={
            project ? (
              <Button variant="accent" size="sm" onClick={handlePickCodeDir}>
                <FolderOpen size={12} />
                Choose folder
              </Button>
            ) : undefined
          }
          className="flex-1 p-6"
        />
        {showSidebarButton && <div className="absolute top-2 right-3">{showSidebarButton}</div>}
        {hasProjectSession && agentColumn}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="flex flex-col flex-1 min-h-0 overflow-hidden bg-[var(--background)]" data-focus-mode={focusMode || undefined} data-compact={compact || undefined}>
    {compact && (
      <div className="flex items-center px-3 h-9 border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
        <SegmentedControl
          size="sm"
          ariaLabel="Shown pane"
          value={compactPane}
          onChange={setCompactPane}
          options={[{ value: "agent", label: "Agent" }, { value: "workbench", label: "Workbench" }]}
        />
      </div>
    )}
    <div className="flex flex-row flex-1 min-h-0 overflow-hidden">
    <div className={cn(
      "flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden",
      // Focus mode: the workbench (its tab strip and the open tabs) is a panel on the right.
      focusMode && "order-2 flex-none w-[42%] min-w-[320px] border-l border-[var(--border)]",
      compact && compactPane === "agent" && "hidden",
    )}>
      {/* ── Main layout row ── */}
      <div className="flex flex-1 min-h-0 overflow-hidden flex-row">

        {/* Left pane — file tree. No border-r on desktop: the resize divider to
            its right provides the visible separator (avoids a double line). */}
        <div
          ref={treePaneRef}
          data-agent-hideable
          className={cn("flex-shrink-0 flex flex-col overflow-hidden", treeHidden && "hidden")}
        >
          <FileTree project={project} root={workDir} branch={folder?.branch ?? null} />
        </div>

        {/* Left resize divider — a real 1.5-wide column with a centred 1px line.
            Washes to a 50% accent glow on hover to match every other resize
            handle in the app (see PreviewPane / UnifiedChatPanel). */}
        <div
          ref={leftDividerRef}
          className={cn("group w-1.5 flex-shrink-0 cursor-col-resize bg-[var(--background)] flex justify-center hover:bg-[color-mix(in_srgb,var(--accent)_50%,transparent)] transition-colors", treeHidden && "hidden")}
          role="separator"
          aria-label="Resize file tree"
        >
          <div className="w-px h-full bg-[var(--border)] group-hover:bg-transparent transition-colors" />
        </div>

        {/* Centre pane — tab bar + editor/diff */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Tab selector for editor / diff / git / architecture */}
          <div className="flex items-center gap-1 px-3 h-9 border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
            <button
              onClick={() => setCentreTab("editor")}
              className={cn(
                "px-2.5 py-1 rounded text-xs font-semibold transition-colors",
                centreTab === "editor"
                  ? "text-[var(--text-primary)] bg-[var(--surface-2)]"
                  : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
              )}
            >
              Editor
            </button>
            <button
              onClick={() => setCentreTab("touched")}
              className={cn(
                "flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold transition-colors",
                centreTab === "touched"
                  ? "text-[var(--text-primary)] bg-[var(--surface-2)]"
                  : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
              )}
            >
              Touched
              {touched.length > 0 && <span className="font-mono font-normal text-2xs text-[var(--text-tertiary)]">{touched.length}</span>}
            </button>
            {codeDirectory && (
              <button
                onClick={() => setCentreTab("diff")}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-semibold transition-colors",
                  centreTab === "diff"
                    ? "text-[var(--text-primary)] bg-[var(--surface-2)]"
                    : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                )}
              >
                Diff
              </button>
            )}
            {codeDirectory && (
              <button
                onClick={() => setCentreTab("git")}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-semibold transition-colors",
                  centreTab === "git"
                    ? "text-[var(--text-primary)] bg-[var(--surface-2)]"
                    : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                )}
              >
                Git
              </button>
            )}
            {codeDirectory && (
              <button
                onClick={() => setCentreTab("architecture")}
                className={cn(
                  "px-2.5 py-1 rounded text-xs font-semibold transition-colors",
                  centreTab === "architecture"
                    ? "text-[var(--text-primary)] bg-[var(--surface-2)]"
                    : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                )}
              >
                Architecture
              </button>
            )}
            <span aria-hidden className="flex-1" />
            <WorkbenchFolderSwitch folders={folders} current={folder?.key ?? null} pinned={pinnedFolder} onChange={setPinnedFolder} dirty={dirtyFolders} />
            {narrow && !focusMode && (
              <IconButton
                label={treeShownNarrow ? "Hide files" : "Show files"}
                pressed={treeShownNarrow}
                onClick={() => setTreeShownNarrow((v) => !v)}
                className="size-auto p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
              >
                <FolderTree size={14} />
              </IconButton>
            )}
            <IconButton
              label={shellCollapsed ? "Show shell" : "Hide shell"}
              shortcut={`${modKey()}J`}
              pressed={!shellCollapsed && !focusMode}
              disabled={focusMode}
              onClick={toggleAgentShell}
              className="size-auto p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
            >
              <PanelBottom size={14} />
            </IconButton>
            <IconButton
              label="Project settings"
              onClick={() => setProjectSettingsOpen(true)}
              className="size-auto p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
            >
              <Settings size={14} />
            </IconButton>
            {showSidebarButton}
          </div>

          {/* Editor content — editor + contextual architecture sidebar (desktop) */}
          <div className={cn("flex-1 min-h-0 overflow-hidden flex flex-row", centreTab !== "editor" && "hidden")}>
            <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
              <AgentEditor />
            </div>
            {codeDirectory && hasOpenFile && (
              <div className="hidden lg:flex">
                <ArchitectureSidebar indexPathOf={indexPathOf} />
              </div>
            )}
          </div>

          {/* What the shown session changed */}
          {centreTab === "touched" && (
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              <SessionTouched />
            </div>
          )}

          {/* Diff content */}
          {codeDirectory && (
            <div className={cn("flex-1 min-h-0 overflow-hidden flex flex-col", centreTab !== "diff" && "hidden")}>
              <DiffViewer cwd={workDir ?? codeDirectory} focusPath={agentDiffFocus} sessionPaths={sessionPaths} />
            </div>
          )}

          {/* Git content */}
          {codeDirectory && (
            <div className={cn("flex-1 min-h-0 overflow-hidden flex flex-col", centreTab !== "git" && "hidden")}>
              <GitView key={workDir ?? codeDirectory} cwd={workDir ?? codeDirectory} />
            </div>
          )}

          {/* Architecture content */}
          {codeDirectory && (
            <div className={cn("flex-1 min-h-0 overflow-hidden flex flex-col", centreTab !== "architecture" && "hidden")}>
              {folder?.branch && (
                <div role="note" className="flex items-center gap-1.5 px-4 py-1.5 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--accent)_8%,transparent)] text-xs text-[var(--text-secondary)] flex-shrink-0">
                  <span>
                    Architecture shows the main checkout, not <span className="font-mono">{folderLabel(folder)}</span>. Merge the branch to see its changes here.
                  </span>
                </div>
              )}
              <ArchitectureView key={codeDirectory} cwd={codeDirectory} />
            </div>
          )}
        </div>
      </div>

      {/* ── Bottom terminal (only when a codeDirectory is set) ─────────────── */}
      {codeDirectory && (
        // ⌘J folds the shell; Focus mode hides it. Hidden, not unmounted: its terminals keep running.
        <div data-agent-hideable className={cn("contents", (shellCollapsed || focusMode) && "hidden")}>
          {/* Horizontal drag divider — a real 6px-tall row (no negative-margin
              overlap trick, so nothing can bleed across it) with a centred 1px
              line. Washes to a 50% accent glow on hover to match every other
              resize handle in the app. */}
          <div
            ref={bottomDividerRef}
            className="group h-1.5 flex-shrink-0 cursor-row-resize bg-[var(--background)] flex items-center hover:bg-[color-mix(in_srgb,var(--accent)_50%,transparent)] transition-colors"
            role="separator"
            aria-label="Resize bottom terminal"
          >
            <div className="h-px w-full bg-[var(--border)] group-hover:bg-transparent transition-colors" />
          </div>
          <div className="flex-shrink-0 flex w-full">
            <AgentBottomTerminal cwd={workDir ?? codeDirectory} folder={folder?.key ?? codeDirectory} folders={folderKeys} height={bottomHeight} />
          </div>
        </div>
      )}

    </div>
      {agentColumn}
    </div>

      {/* Project settings modal */}
      <ProjectSettingsModal open={projectSettingsOpen} onClose={() => setProjectSettingsOpen(false)} />

    </div>
  );
}
