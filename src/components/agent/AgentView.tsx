"use client";

/** Codebase owns the workbench and shell. Conversations live in the app rail. */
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
import { Bot, FolderOpen, FolderTree, PanelBottom, Settings } from "lucide-react";
import { useResizeObserver } from "@/lib/viz/hooks";
import { modKey } from "@/components/layout/sidebar-utils";
import { cn } from "@/lib/utils";
import { ProjectSettingsModal } from "./ProjectSettingsModal";
import { useResizableDivider } from "@/hooks/useResizableDivider";
import { IconButton } from "@/components/ui/icon-button";
import { SessionTouched, useShownSessionTouched } from "./SessionTouched";
import { touchedFilePaths } from "@/lib/conversation/session-touched";
/** Below this view width the file tree folds away. */
const NARROW_VIEW_WIDTH = 960;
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
  const { shellCollapsed, toggleAgentShell } = useCairnStore(useShallow((s) => ({
    shellCollapsed: s.agentShellCollapsed,
    toggleAgentShell: s.toggleAgentShell,
  })));
  const rootRef = useRef<HTMLDivElement>(null);
  const [viewWidth, setViewWidth] = useState(0);
  // 0 while hidden (display: none): keep the last real width.
  useResizeObserver(rootRef, (el) => { if (el.clientWidth > 0) setViewWidth(el.clientWidth); });
  const narrow = viewWidth > 0 && viewWidth < NARROW_VIEW_WIDTH;
  const [treeShownNarrow, setTreeShownNarrow] = useState(false);
  const treeHidden = narrow && !treeShownNarrow;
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
  const leftDividerRef   = useRef<HTMLDivElement>(null);
  const bottomDividerRef = useRef<HTMLDivElement>(null);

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

  if (!codeDirectory) {
    return (
      <div className="relative flex flex-1 min-h-0 overflow-hidden bg-[var(--background)]">
        <EmptyState
          icon={Bot}
          iconTone="accent"
          title="No codebase connected"
          description="This project has no code directory. Choose one to start coding sessions. You can still use Chat from Conversations."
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
      </div>
    );
  }

  return (
    <div ref={rootRef} className="flex flex-col flex-1 min-h-0 overflow-hidden bg-[var(--background)]">
      {/* ── Main layout row ── */}
      <div className="flex flex-1 min-h-0 overflow-hidden flex-row">

        {/* Left pane — file tree. No border-r on desktop: the resize divider to
            its right provides the visible separator (avoids a double line). */}
        <div
          ref={treePaneRef}
          className={cn("flex-shrink-0 flex flex-col overflow-hidden", treeHidden && "hidden")}
        >
          <FileTree project={project} root={workDir} branch={folder?.branch ?? null} />
        </div>

        {/* Extend the hit area over both panes without reserving a gutter. */}
        <div
          ref={leftDividerRef}
          className={cn("relative z-10 w-px shrink-0 cursor-col-resize bg-[var(--border)] hover:bg-[var(--accent)] before:absolute before:inset-y-0 before:-inset-x-1", treeHidden && "hidden")}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize file tree"
        />

        {/* Centre pane — tab bar + editor/diff */}
        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {/* Tab selector for editor / diff / git / architecture */}
          <div className="flex items-center gap-1 px-3 h-pane-header border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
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
            {narrow && (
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
              pressed={!shellCollapsed}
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
        // ⌘J folds the shell while its terminals keep running.
        <div className={cn("contents", shellCollapsed && "hidden")}>
          <div
            ref={bottomDividerRef}
            className="relative z-10 h-px shrink-0 cursor-row-resize bg-[var(--border)] hover:bg-[var(--accent)] before:absolute before:inset-x-0 before:-inset-y-1"
            role="separator"
            aria-label="Resize bottom terminal"
          />
          <div className="flex-shrink-0 flex w-full">
            <AgentBottomTerminal cwd={workDir ?? codeDirectory} folder={folder?.key ?? codeDirectory} folders={folderKeys} height={bottomHeight} />
          </div>
        </div>
      )}

      {/* Project settings modal */}
      <ProjectSettingsModal open={projectSettingsOpen} onClose={() => setProjectSettingsOpen(false)} />

    </div>
  );
}
