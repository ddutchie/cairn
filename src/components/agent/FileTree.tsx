"use client";

/**
 * FileTree — directory listing for the Agent view left pane.
 *
 * Reads the project's code_directory via agent:readDir IPC.
 * Expand/collapse directories on click. A file click opens a preview tab; a double-click keeps it.
 */

import { useState, useEffect, useCallback, useRef } from "react";
import {
  ChevronRight, ChevronDown, FolderOpen, Folder,
  FileText, FileCode, FileJson, Settings, AlertCircle, Search, X,
  Copy, ExternalLink, FolderSearch, GitBranch,
} from "lucide-react";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { RefreshSpin } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useCairnStore } from "@/store";
import { activeFilePath } from "@/lib/workbench-tabs";
import { modKey } from "@/components/layout/sidebar-utils";
import { useShallow } from "zustand/react/shallow";
import type { Project } from "@/types";
import type { DirEntry, FileSearchResult } from "../../../shared/types/coding-agent";
import { agentClient } from "@/lib/ipc/agent";
import { IconButton } from "@/components/ui/icon-button";

// ── Types ─────────────────────────────────────────────────────────────────────


interface TreeNodeProps {
  entry: DirEntry;
  depth: number;
  activePath: string | null;
  /** A click opens a preview tab; `keep` (double-click, "Open") opens it for keeps. */
  onFileClick: (path: string, keep?: boolean) => void;
}

// ── File icon helper ──────────────────────────────────────────────────────────

function FileIcon({ name, size = 12 }: { name: string; size?: number }) {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (["json", "jsonc"].includes(ext)) return <FileJson size={size} />;
  if (["ts", "tsx", "js", "jsx", "py", "go", "rs", "rb", "java", "c", "cpp", "cs"].includes(ext))
    return <FileCode size={size} />;
  if (["yml", "yaml", "toml", "env", "ini", "cfg"].includes(ext))
    return <Settings size={size} />;
  return <FileText size={size} />;
}

/** Right-click menu shared by file and directory rows. */
function EntryContextMenu({ entry, onOpen, children }: { entry: DirEntry; onOpen: () => void; children: React.ReactElement }) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent>
        <ContextMenuItem onSelect={onOpen}>
          <ExternalLink size={13} /> {entry.type === "dir" ? "Toggle folder" : "Open file"}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void agentClient.revealPath(entry.path).catch(() => {})}>
          <FolderSearch size={13} /> Reveal in Finder
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(entry.path)}>
          <Copy size={13} /> Copy path
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(entry.name)}>
          <Copy size={13} /> Copy name
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

// ── Single tree node ──────────────────────────────────────────────────────────

function TreeNode({ entry, depth, activePath, onFileClick }: TreeNodeProps) {
  const [expanded, setExpanded] = useState(false);
  const [children, setChildren] = useState<DirEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const toggle = useCallback(async () => {
    if (entry.type !== "dir") return;
    // Re-read on every expand so externally-added/removed files show up — the
    // listing is otherwise cached in `children` for the node's lifetime.
    if (!expanded) {
      setLoading(true);
      setLoadError(null);
      try {
        const entries = await agentClient.readDir(entry.path);
        if (entries) setChildren(entries);
      } catch (e) {
        setLoadError(String(e));
      } finally {
        setLoading(false);
      }
    }
    setExpanded((v) => !v);
  }, [entry, expanded]);

  const isActive = activePath === entry.path;
  const indent = depth * 12;

  if (entry.type === "dir") {
    return (
      <div>
        <EntryContextMenu entry={entry} onOpen={toggle}>
        <button
          onClick={toggle}
          className={cn(
            "flex items-center gap-1 w-full px-2 py-0.5 text-sm transition-colors text-left rounded-sm",
            "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
          )}
          style={{ paddingLeft: `${indent + 8}px` }}
        >
          {expanded
            ? <ChevronDown size={10} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            : <ChevronRight size={10} className="flex-shrink-0 text-[var(--text-tertiary)]" />}
          <FolderOpen size={12} className="flex-shrink-0 text-[var(--text-tertiary)]" />
          <span className="truncate font-medium">{entry.name}</span>
          {loading && <span className="ml-auto text-xs text-[var(--text-tertiary)]">…</span>}
        </button>
        </EntryContextMenu>
        {expanded && loadError && (
          <p className="px-3 py-1 text-xs text-[var(--danger)]" style={{ paddingLeft: `${indent + 20}px` }}>
            {loadError}
          </p>
        )}
        {expanded && children && (
          <div>
            {children.map((child) => (
              <TreeNode
                key={child.path}
                entry={child}
                depth={depth + 1}
                activePath={activePath}
                onFileClick={onFileClick}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <EntryContextMenu entry={entry} onOpen={() => onFileClick(entry.path, true)}>
    <button
      onClick={() => onFileClick(entry.path)}
      onDoubleClick={() => onFileClick(entry.path, true)}
      className={cn(
        "flex items-center gap-1.5 w-full px-2 py-0.5 text-sm transition-colors text-left rounded-sm",
        isActive
          ? "text-[var(--accent)] bg-[var(--accent-dim)]"
          : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
      )}
      style={{ paddingLeft: `${indent + 20}px` }}
    >
      <FileIcon name={entry.name} />
      <span className="truncate">{entry.name}</span>
    </button>
    </EntryContextMenu>
  );
}

// ── FileTree root ─────────────────────────────────────────────────────────────

interface FileTreeProps {
  project: Project | null;
  /** The folder to list instead of the project's code folder (the shown session's worktree). */
  root?: string | null;
  /** The worktree's branch, shown beside the folder name. */
  branch?: string | null;
}

export function FileTree({ project, root, branch }: FileTreeProps) {
  const { activeEditorFile, openWorkbenchItem, updateProject } = useCairnStore(useShallow((s) => ({
    activeEditorFile: activeFilePath({ tabs: s.workbenchTabs, activeKey: s.activeWorkbenchKey }),
    openWorkbenchItem: s.openWorkbenchItem,
    updateProject: s.updateProject,
  })));
  const openFile = (path: string, keep?: boolean) => openWorkbenchItem({ kind: "file", path }, { preview: !keep });
  const [rootEntries, setRootEntries] = useState<DirEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped to force-remount tree nodes (clearing their cached `children`) on
  // a manual refresh — see refresh().
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [mod] = useState(() => modKey());

  // File search mode
  const [searchActive, setSearchActive] = useState(false);
  const [searchQuery, setSearchQuery]   = useState("");
  const [searchResults, setSearchResults] = useState<FileSearchResult[]>([]);
  const [searching, setSearching]       = useState(false);
  const searchInputRef                  = useRef<HTMLInputElement>(null);

  const codeDirectory = root ?? project?.codeDirectory ?? null;
  // Named after the project's folder even when listing a worktree (whose folder name is an id).
  const folderName = (project?.codeDirectory ?? codeDirectory ?? "").split(/[\\/]/).filter(Boolean).pop() ?? "Files";

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!codeDirectory) { setRootEntries(null); return; }
    setError(null);
    agentClient.readDir(codeDirectory)
      .then((entries) => setRootEntries(entries))
      .catch((e: unknown) => setError(String(e)));
  }, [codeDirectory]);

  // Manual refresh: re-read the root listing and remount all nodes (bumping
  // refreshKey resets each TreeNode's cached `children`), picking up any files
  // added/removed externally since the tree was first read.
  const refresh = useCallback(async () => {
    if (!codeDirectory) return;
    setRefreshing(true);
    setError(null);
    try {
      const entries = await agentClient.readDir(codeDirectory);
      if (entries) setRootEntries(entries);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setRefreshing(false);
    }
  }, [codeDirectory]);

  // Auto-refresh when the Agent's GitView detects a change in the working-tree
  // file set (e.g. a new untracked file). Piggybacks on GitView's git-status
  // poll so the tree stays fresh without its own watcher.
  useEffect(() => {
    if (!codeDirectory) return;
    function onFilesChanged() { void refresh(); }
    window.addEventListener("cairn:agent-files-changed", onFilesChanged);
    return () => window.removeEventListener("cairn:agent-files-changed", onFilesChanged);
  }, [codeDirectory, refresh]);

  // ⌘⇧F / Ctrl+⇧F — toggle file search
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const modPressed = e.metaKey || e.ctrlKey;
      // e.key is "F" (uppercase) when Shift is held on most platforms,
      // but normalise to lowercase to be safe across keyboard layouts.
      const key = e.key.toLowerCase();
      if (modPressed && e.shiftKey && key === "f") {
        e.preventDefault();  // always prevent — even if no codeDirectory, avoid native find-in-page
        e.stopPropagation();
        if (!codeDirectory) return;
        setSearchActive((v) => {
          const next = !v;
          if (!next) { setSearchQuery(""); setSearchResults([]); }
          return next;
        });
        setTimeout(() => searchInputRef.current?.focus(), 0);
      } else if (e.key === "Escape") {
        setSearchActive((v) => {
          if (v) { setSearchQuery(""); setSearchResults([]); }
          return false;
        });
      }
    }
    window.addEventListener("keydown", handleKeyDown, true); // capture phase — fires before page.tsx
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [codeDirectory]);

  // Run search whenever query changes
  useEffect(() => {
    if (!searchActive || !codeDirectory || !searchQuery.trim()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSearchResults([]);
      return;
    }
    const q = searchQuery.trim();
    setSearching(true);
    agentClient.searchFiles(codeDirectory, q)
      .then((results) => setSearchResults(results ?? []))
      .catch(() => setSearchResults([]))
      .finally(() => setSearching(false));
  }, [searchQuery, searchActive, codeDirectory]);

  async function handlePickCodeDir() {
    if (!project) return;
    const picked = await agentClient.pickDirectory().catch(() => null);
    if (picked) updateProject(project.id, { codeDirectory: picked });
  }

  if (!codeDirectory) {
    return (
      <EmptyState
        icon={Folder}
        title="No code directory set"
        action={
          <Button variant="ghost" size="xs" onClick={handlePickCodeDir} className="text-[var(--accent)]">
            <FolderOpen size={11} />
            Choose folder
          </Button>
        }
        className="h-full p-4"
      />
    );
  }

  if (error) {
    return (
      <EmptyState
        icon={AlertCircle}
        iconTone="danger"
        title={error}
        className="h-full p-4"
      />
    );
  }

  if (!rootEntries) {
    return (
      <div className="flex items-center justify-center flex-1">
        <span className="text-xs text-[var(--text-tertiary)]">Loading…</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
      {/* Header */}
      {searchActive ? (
        <div className="flex items-center gap-1.5 px-3 h-pane-header border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
          <Search size={11} className="text-[var(--text-tertiary)] flex-shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files…"
            className="flex-1 min-w-0 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
          <IconButton
            label="Close search"
            onClick={() => { setSearchActive(false); setSearchQuery(""); setSearchResults([]); }}
            className="size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          >
            <X size={11} />
          </IconButton>
        </div>
      ) : (
        <div className="flex items-center gap-1.5 px-3 h-pane-header border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
          <FolderOpen size={12} className="text-[var(--text-tertiary)]" />
          <span className="text-xs font-medium text-[var(--text-tertiary)] truncate flex-1 min-w-0">
            {folderName}
            {branch && (
              <span className="ml-1.5 inline-flex items-center gap-0.5 font-mono font-normal text-2xs text-[var(--text-tertiary)]">
                <GitBranch size={10} aria-hidden />{branch}
              </span>
            )}
          </span>
          <IconButton
            label="Refresh file tree" tooltip="Refresh"
            onClick={refresh}
            disabled={refreshing}
            className="size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            <RefreshSpin size={11} spinning={refreshing} />
          </IconButton>
          <IconButton
            label={`Search files (${mod}\u21e7F)`}
            onClick={() => { setSearchActive(true); setTimeout(() => searchInputRef.current?.focus(), 0); }}
            className="size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
          >
            <Search size={11} />
          </IconButton>
        </div>
      )}

      {/* Body — search results or file tree */}
      <div className="flex-1 overflow-y-auto py-1">
        {searchActive ? (
          <>
            {searching && (
              <p className="text-xs text-[var(--text-tertiary)] px-3 py-2">Searching…</p>
            )}
            {!searching && searchQuery.trim() && searchResults.length === 0 && (
              <EmptyState title="No files found" />
            )}
            {!searching && !searchQuery.trim() && (
              <p className="text-xs text-[var(--text-tertiary)] px-3 py-4 text-center">Type to search files</p>
            )}
            {searchResults.map((result) => (
              <button
                key={result.path}
                onClick={() => { openFile(result.path, true); setSearchActive(false); setSearchQuery(""); setSearchResults([]); }}
                className={cn(
                  "flex flex-col w-full px-3 py-1 text-left transition-colors rounded-sm",
                  activeEditorFile === result.path
                    ? "text-[var(--accent)] bg-[var(--accent-dim)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
                )}
              >
                <span className="text-sm truncate flex items-center gap-1.5">
                  <FileIcon name={result.name} size={11} />
                  {result.name}
                </span>
                <span className="text-xs text-[var(--text-tertiary)] truncate pl-4">
                  {result.relativePath.split("/").slice(0, -1).join("/") || "."}
                </span>
              </button>
            ))}
          </>
        ) : (
          <>
            {rootEntries.map((entry) => (
              <TreeNode
                key={`${refreshKey}:${entry.path}`}
                entry={entry}
                depth={0}
                activePath={activeEditorFile}
                onFileClick={openFile}
              />
            ))}
            {rootEntries.length === 0 && (
              <p className="text-xs text-[var(--text-tertiary)] px-3 py-4 text-center">
                This folder is empty.
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
