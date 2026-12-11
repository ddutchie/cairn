"use client";

/**
 * AgentEditor — the Agent view's workbench tab strip: files, notes, tasks and
 * people (`workbenchTabs`, see `lib/workbench-tabs.ts`).
 *
 * - Preview tabs (italic) are replaced by the next preview; editing, a
 *   double-click or "Keep open" keeps them.
 * - One CM6 instance per open file, CSS-hidden when not active (preserves state).
 *   Notes, tasks and people mount only while their tab is selected.
 * - Syntax highlighting via HighlightStyle matched to CodeBlock.tsx palette.
 * - .md files get a Preview toggle that renders via NoteMarkdownPreview.
 * - Cmd/Ctrl+S saves the active file.
 * - Dirty dot per tab.
 */

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { X, Save, FileCode, Eye, ImageIcon, FileText, SquareCheck, User, Pin, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useIsDark } from "@/hooks/useIsDark";
import { useCairnStore } from "@/store";
import { CairnEvents } from "@/lib/events";
import { useShallow } from "zustand/react/shallow";
import { NoteMarkdownPreview } from "@/components/notes/NoteMarkdownPreview";
import { EmptyState } from "@/components/ui/empty-state";
import { Tooltip } from "@/components/ui/tooltip";
import { StatusDot } from "@/components/ui/status-dot";
import { FileEditorInner } from "./FileEditorInner";
import { ImageViewer } from "./ImageViewer";
import { modKey } from "@/components/layout/sidebar-utils";
import { IconButton } from "@/components/ui/icon-button";
import { agentClient } from "@/lib/ipc/agent";
import { hasElectron } from "@/lib/ipc/client";
import { NoteEditor } from "@/components/notes/note-editor";
import { CardDetailPanel } from "@/components/kanban/card-detail-panel";
import { PersonPanel } from "@/components/people/PersonPanel";
import { revealCard, revealNote } from "@/lib/events";
import type { WorkbenchTab } from "@/lib/workbench-tabs";
import { selectVisibleWorkbenchTabs } from "@/store/slices/terminal-sessions";

const isMarkdown = (p: string) => p.endsWith(".md") || p.endsWith(".mdx");
const isImage = (p: string) => /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif|tiff?)$/i.test(p);
const KIND_NAME = { note: "Note", task: "Task", person: "Person" } as const;

// ── AgentEditor ───────────────────────────────────────────────────────────────

export function AgentEditor() {
  const {
    allTabs, folders, followFolder, pinnedFolder, activeKey, closeWorkbenchTab, keepWorkbenchTab, setActiveWorkbenchKey, activeProjectId, projects,
    notes, cards, people, setView, selectPerson,
  } = useCairnStore(useShallow((s) => ({
    allTabs: s.workbenchTabs,
    folders: s.workbenchFolders,
    followFolder: s.workbenchFollowFolder,
    pinnedFolder: s.workbenchPinnedFolder,
    activeKey: s.activeWorkbenchKey,
    closeWorkbenchTab: s.closeWorkbenchTab,
    keepWorkbenchTab: s.keepWorkbenchTab,
    setActiveWorkbenchKey: s.setActiveWorkbenchKey,
    activeProjectId: s.activeProjectId,
    projects: s.projects,
    notes: s.notes,
    cards: s.cards,
    people: s.people,
    setView: s.setView,
    selectPerson: s.selectPerson,
  })));
  // The strip shows the workbench folder's tabs (and notes, tasks, people).
  const tabs = useMemo(() => selectVisibleWorkbenchTabs({
    workbenchTabs: allTabs, workbenchFolders: folders, workbenchFollowFolder: followFolder, workbenchPinnedFolder: pinnedFolder,
  }), [allTabs, folders, followFolder, pinnedFolder]);
  const filePathOf = (tab: WorkbenchTab) => (tab.item.kind === "file" ? tab.item.path : null);
  // Every open file keeps its editor mounted, in any folder, so unsaved changes survive a folder switch.
  const fileTabs = allTabs.filter((t) => t.item.kind === "file");

  // Dirty state per file path
  const [dirtyFiles, setDirtyFiles] = useState<Set<string>>(new Set());
  // Saving state per file
  const [savingFiles, setSavingFiles] = useState<Set<string>>(new Set());
  // Preview mode (md files only) per file
  const [previewFiles, setPreviewFiles] = useState<Set<string>>(new Set());
  // Preview content cache: path → content string
  const [previewContent, setPreviewContent] = useState<Record<string, string>>({});
  const [mod] = useState(() => modKey());

  const isDark = useIsDark();

  // The folder switch marks folders with unsaved files.
  const setDirtyWorkbenchFiles = useCairnStore((s) => s.setDirtyWorkbenchFiles);
  useEffect(() => { setDirtyWorkbenchFiles([...dirtyFiles]); }, [dirtyFiles, setDirtyWorkbenchFiles]);

  const handleDirtyChange = useCallback((path: string, dirty: boolean) => {
    // Editing a preview tab keeps it.
    if (dirty) keepWorkbenchTab(`file:${path}`);
    setDirtyFiles((prev) => {
      const next = new Set(prev);
      if (dirty) { next.add(path); } else { next.delete(path); }
      return next;
    });
  }, [keepWorkbenchTab]);

  // Debounced per-file re-index timers, keyed by file path. On save we schedule
  // an incremental reindex ~800ms later; rapid saves coalesce into one, and the
  // whole tree is never re-walked.
  const reindexTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  useEffect(() => {
    const timers = reindexTimers.current;
    return () => { for (const t of timers.values()) clearTimeout(t); };
  }, []);
  const scheduleReindex = useCallback((path: string) => {
    const root = projects.find((p) => p.id === activeProjectId)?.codeDirectory;
    if (!root || !hasElectron()) return;
    // The index covers the checkout; a worktree's files are indexed once merged.
    if (!path.startsWith(root.replace(/[\\/]+$/, "") + "/") && !path.startsWith(root.replace(/[\\/]+$/, "") + "\\")) return;
    const timers = reindexTimers.current;
    const existing = timers.get(path);
    if (existing) clearTimeout(existing);
    timers.set(path, setTimeout(() => {
      timers.delete(path);
      agentClient
        .codebaseReindexFile(root, path)
        .then((changed) => { if (changed) window.dispatchEvent(CairnEvents.agentFilesChanged()); })
        .catch(() => {});
    }, 800));
  }, [projects, activeProjectId]);

  const handleSave = useCallback(async (path: string, content: string) => {
    if (!hasElectron()) return;
    setSavingFiles((prev) => new Set(prev).add(path));
    try {
      await agentClient.writeFile(path, content);
      handleDirtyChange(path, false);
      // Refresh preview content if in preview mode
      setPreviewContent((prev) => ({ ...prev, [path]: content }));
      // Debounced incremental re-index of this file so the Architecture views
      // stay current as you edit, without re-walking the whole tree.
      scheduleReindex(path);
    } finally {
      setSavingFiles((prev) => { const n = new Set(prev); n.delete(path); return n; });
    }
  }, [handleDirtyChange, scheduleReindex]);

  const togglePreview = useCallback(async (path: string) => {
    setPreviewFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) { next.delete(path); return next; }
      next.add(path);
      return next;
    });
    // Load current content for preview if not cached
    if (!previewContent[path] && hasElectron()) {
      const content = await agentClient.readFile(path);
      setPreviewContent((prev) => ({ ...prev, [path]: content ?? "" }));
    }
  }, [previewContent]);

  const handleClose = useCallback((e: React.SyntheticEvent, tab: WorkbenchTab) => {
    e.stopPropagation();
    closeWorkbenchTab(tab.key);
    const path = tab.item.kind === "file" ? tab.item.path : null;
    if (!path) return;
    setDirtyFiles((prev) => { const n = new Set(prev); n.delete(path); return n; });
    setPreviewFiles((prev) => { const n = new Set(prev); n.delete(path); return n; });
    setPreviewContent((prev) => { const n = { ...prev }; delete n[path]; return n; });
  }, [closeWorkbenchTab]);

  // ── Empty state ──────────────────────────────────────────────────────────
  if (allTabs.length === 0) {
    return (
      <EmptyState
        icon={FileCode}
        title="Nothing open"
        description="Choose a file in the tree on the left. Notes, tasks and files the agent links to open here too."
        className="p-8"
      />
    );
  }

  // Null when this folder has nothing open (other folders' editors stay mounted, hidden).
  const activeTab: WorkbenchTab | null = tabs.find((t) => t.key === activeKey) ?? tabs[0] ?? null;
  const activeFile = activeTab ? filePathOf(activeTab) : null;
  const activeEntityId = activeTab && activeTab.item.kind !== "file" ? activeTab.item.id : null;

  function titleOf(tab: WorkbenchTab): string {
    const item = tab.item;
    if (item.kind === "file") return item.path.split("/").pop() ?? item.path;
    if (item.kind === "note") return notes.find((n) => n.id === item.id)?.title || "Untitled note";
    if (item.kind === "task") return cards.find((c) => c.id === item.id)?.title || "Untitled task";
    return people.find((p) => p.id === item.id)?.name || "Person";
  }

  /** Leave the Agent view for the item's own view (Notes, Board, People). */
  function openInOwnView(tab: WorkbenchTab) {
    const item = tab.item;
    if (item.kind === "note") revealNote(setView, item.id);
    else if (item.kind === "task") revealCard(setView, item.id);
    else if (item.kind === "person") { setView("people"); selectPerson(item.id); }
  }

  const activeProject = projects.find((p) => p.id === activeProjectId);
  const projectRoot = activeProject?.codeDirectory ?? undefined;

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-hidden">

      {/* Tab strip */}
      <div className="flex items-stretch gap-0 h-9 border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0 overflow-x-auto overflow-y-hidden">
        {tabs.map((tab) => {
          const filePath = filePathOf(tab);
          const name = titleOf(tab);
          const isActive = tab.key === activeTab?.key;
          const isDirty = !!filePath && dirtyFiles.has(filePath);
          const isSaving = !!filePath && savingFiles.has(filePath);
          const inPreview = !!filePath && previewFiles.has(filePath);
          const kindIcon = tab.item.kind === "note" ? <FileText size={10} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            : tab.item.kind === "task" ? <SquareCheck size={10} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            : tab.item.kind === "person" ? <User size={10} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            : filePath && isImage(filePath) ? <ImageIcon size={10} className="flex-shrink-0 text-[var(--text-tertiary)]" /> : null;

          return (
            <div
              key={tab.key}
              data-testid="workbench-tab"
              data-preview={tab.preview || undefined}
              onClick={() => setActiveWorkbenchKey(tab.key)}
              // A double-click keeps a preview tab (VS Code's rule).
              onDoubleClick={() => keepWorkbenchTab(tab.key)}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  handleClose(e, tab);
                }
              }}
              title={filePath ?? `${KIND_NAME[tab.item.kind as keyof typeof KIND_NAME]}: ${name}`}
              className={cn(
                "group flex items-center gap-1.5 px-3 py-1.5 text-xs cursor-pointer select-none flex-shrink-0 border-r border-[var(--border)] transition-colors",
                isActive
                  ? "bg-[var(--background)] text-[var(--text-primary)] border-b-2 border-b-[var(--accent)]"
                  : "bg-[var(--surface)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-2)]"
              )}
            >
              {kindIcon}
              <span className={cn("max-w-[120px] truncate", tab.preview && "italic")}>{name}</span>
              {tab.preview && <span className="sr-only">(preview)</span>}
              {filePath && !isImage(filePath) && (isDirty || isSaving) && (
                <>
                  <StatusDot color={isSaving ? "var(--text-tertiary)" : "var(--accent)"} />
                  <span className="sr-only">{isSaving ? "Saving…" : "Unsaved changes"}</span>
                </>
              )}
              {/* Preview toggle for md files */}
              {isActive && filePath && isMarkdown(filePath) && (
                <IconButton
                  label={inPreview ? "Edit" : "Preview"}
                  onClick={(e) => { e.stopPropagation(); togglePreview(filePath); }}
                  className={cn("size-auto p-0.5", inPreview
                      ? "text-[var(--accent)]"
                      : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] opacity-0 group-hover:opacity-100")}
                >
                  <Eye size={10} />
                </IconButton>
              )}
              {tab.preview && (
                <IconButton
                  label="Keep open"
                  onClick={(e) => { e.stopPropagation(); keepWorkbenchTab(tab.key); }}
                  className="size-auto p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                >
                  <Pin size={10} />
                </IconButton>
              )}
              <IconButton
                label="Close"
                onClick={(e) => handleClose(e, tab)}
                className="size-auto p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] opacity-0 group-hover:opacity-100 transition-opacity"
              >
                <X size={10} />
              </IconButton>
            </div>
          );
        })}

        {/* Save button for the active file; "Open in …" for a note, task or person */}
        <div className="ml-auto flex items-center px-2 flex-shrink-0">
          {activeTab && activeTab.item.kind !== "file" && (
            <button
              type="button"
              onClick={() => openInOwnView(activeTab)}
              className="flex items-center gap-1 px-2 py-0.5 rounded text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors"
            >
              Open in {activeTab.item.kind === "note" ? "Notes" : activeTab.item.kind === "task" ? "Board" : "People"}
              <ArrowUpRight size={11} aria-hidden />
            </button>
          )}
          {activeFile && dirtyFiles.has(activeFile) && (
            <Tooltip content={`Save (${mod}S)`} side="bottom">
              <button
                onClick={() => {
                  document.dispatchEvent(new CustomEvent("agent-editor-save", { detail: activeFile }));
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded text-xs text-[var(--accent)] hover:bg-[var(--accent-dim)] transition-colors"
              >
                <Save size={11} />
                {activeFile && savingFiles.has(activeFile) ? "Saving…" : "Save"}
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Editor instances — one per file, CSS-hidden when inactive */}
      <div
        className="flex-1 min-h-0 relative overflow-hidden"
        // Typing in a preview tab (a note, a task field) keeps it.
        onKeyDownCapture={(e) => { if (activeTab?.preview && e.key.length === 1 && !e.metaKey && !e.ctrlKey) keepWorkbenchTab(activeTab.key); }}
      >
        {!activeTab && (
          <EmptyState
            icon={FileCode}
            title="Nothing open in this folder"
            description="Files you open here stay with this folder. Choose one in the tree on the left."
            className="p-8"
          />
        )}
        {activeTab?.item.kind === "note" && (() => {
          const note = notes.find((n) => n.id === activeEntityId);
          return note
            ? <div className="absolute inset-0 overflow-auto"><NoteEditor key={note.id} note={note} /></div>
            : <EmptyState title="Note not found or deleted" className="p-8" />;
        })()}
        {activeTab?.item.kind === "task" && (() => {
          const card = cards.find((c) => c.id === activeEntityId);
          return card
            ? <div className="absolute inset-0 flex flex-col overflow-hidden"><CardDetailPanel key={card.id} cardId={card.id} onClose={() => closeWorkbenchTab(activeTab.key)} /></div>
            : <EmptyState title="Task not found or deleted" className="p-8" />;
        })()}
        {activeTab?.item.kind === "person" && activeEntityId && (
          <div className="absolute inset-0 overflow-auto"><PersonPanel personId={activeEntityId} /></div>
        )}
        {fileTabs.map((tab) => {
          const filePath = filePathOf(tab)!;
          const isActive = tab.key === activeTab?.key;
          const inPreview = previewFiles.has(filePath);

          return (
            <div key={tab.key} className={cn("absolute inset-0", !isActive && "hidden")}>
              {/* Image viewer — replaces CM6 for binary image files */}
              {isImage(filePath) ? (
                <ImageViewer filePath={filePath} />
              
              ) : (
                <>
                  {/* CM6 editor — hidden (not unmounted) when preview is active */}
                  <div className={cn("absolute inset-0", inPreview && "hidden")}>
                    <FileEditorInner
                      filePath={filePath}
                      isActive={isActive && !inPreview}
                      isDark={isDark}
                      onDirtyChange={handleDirtyChange}
                      onSave={handleSave}
                    />
                  </div>
                  {/* Markdown preview */}
                  {inPreview && (
                    <div className="absolute inset-0 overflow-y-auto">
                      <NoteMarkdownPreview
                        content={previewContent[filePath] ?? ""}
                        filePath={filePath}
                        projectRoot={projectRoot}
                      />
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}


