"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { FileText, Plus, Wand2, ChevronDown, ChevronRight } from "lucide-react";
import { requestNoteFind } from "@/lib/note-find";
import { useHiddenPersonaIds, withoutPersonaNotes } from "@/lib/persona-notes";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { MIN_NOTES_SIDEBAR_WIDTH, MAX_NOTES_SIDEBAR_WIDTH } from "@/store/slices/ui";
import { NoteEditor } from "./note-editor";
import { PrdModal } from "./notes-view/PrdModal";
import { MoveNoteModal } from "./notes-view/MoveNoteModal";
import { useNoteFilter } from "./notes-view/useNoteFilter";
import { buildFolderTree, type FolderNode } from "./notes-view/buildFolderTree";
import { sortTagsByUsage } from "@/lib/tag-utils";
import { FolderPickerDialog } from "./notes-view/FolderPickerDialog";
import { NotesSidebarHeader } from "./notes-view/NotesSidebarHeader";
import { NotesFilterBar } from "./notes-view/NotesFilterBar";
import { NotesListBody } from "./notes-view/NotesListBody";
import { DeleteNoteDialog } from "./notes-view/DeleteNoteDialog";
import { useNotesDragDrop } from "./notes-view/useNotesDragDrop";
import { instantiateTemplate, defaultTitleFromTemplate, templateDisplayName, orderTemplatesForProject } from "../../../shared/notes/templates";
import type { Note } from "@/types";
import { excerptFor } from "@/lib/note-text";
import { useResizableDivider } from "@/hooks/useResizableDivider";

// ── NotesView orchestrator ──────────────────────────────────────────────────

/** How many tag-filter chips are shown before collapsing behind a "+N" pill. */
const TAG_FILTER_CAP = 6;

export function NotesView() {
  const {
    activeProjectId, activeWorkspaceId,
    getProjectNotes, getArchivedProjectNotes, getProjectTemplates,
    createNote, updateNote, deleteNote,
    archiveNote, restoreNote, moveNoteToProject, moveFolderToProject, moveNoteToFolder, moveFolder,
    revealNote,
    getTagById,
    getWorkspaceProjects,
    notes: allNotes,
    aiConfig,
    notesSidebarWidth,
    setNotesSidebarWidth,
    notesCollapsedFolders,
    toggleNotesFolder,
    setNotesFolderCollapsed,
    notesFullscreen,
    toggleNotesFullscreen,
    loadNoteBody,
    noteChangeMarks,
    personaNoteIds, showPersonaNotes, setShowPersonaNotes, loadPersonaNoteIds,
  } = useCairnStore(useShallow((s) => ({
    activeProjectId:         s.activeProjectId,
    activeWorkspaceId:       s.activeWorkspaceId,
    getProjectNotes:         s.getProjectNotes,
    getArchivedProjectNotes: s.getArchivedProjectNotes,
    getProjectTemplates:     s.getProjectTemplates,
    createNote:              s.createNote,
    updateNote:              s.updateNote,
    loadNoteBody:            s.loadNoteBody,
    deleteNote:              s.deleteNote,
    archiveNote:             s.archiveNote,
    restoreNote:             s.restoreNote,
    moveNoteToProject:       s.moveNoteToProject,
    moveFolderToProject:     s.moveFolderToProject,
    moveNoteToFolder:        s.moveNoteToFolder,
    moveFolder:              s.moveFolder,
    revealNote:              s.revealNote,
    getTagById:              s.getTagById,
    getWorkspaceProjects:    s.getWorkspaceProjects,
    notes:                   s.notes,
    aiConfig:                s.aiConfig,
    notesSidebarWidth:       s.notesSidebarWidth,
    setNotesSidebarWidth:    s.setNotesSidebarWidth,
    notesCollapsedFolders:   s.notesCollapsedFolders,
    toggleNotesFolder:       s.toggleNotesFolder,
    setNotesFolderCollapsed: s.setNotesFolderCollapsed,
    notesFullscreen:         s.notesFullscreen,
    toggleNotesFullscreen:   s.toggleNotesFullscreen,
    noteChangeMarks:         s.noteChangeMarks,
    personaNoteIds:          s.personaNoteIds,
    showPersonaNotes:        s.showPersonaNotes,
    setShowPersonaNotes:     s.setShowPersonaNotes,
    loadPersonaNoteIds:      s.loadPersonaNoteIds,
  })));
  const hiddenPersona = useHiddenPersonaIds();
  // Refresh the persona-note set on open (the store keeps it current after that).
  useEffect(() => {
    void loadPersonaNoteIds();
  }, [activeWorkspaceId, loadPersonaNoteIds]);
  const aiEnabled = aiConfig.aiEnabled ?? true;

  const [activeNoteId, setActiveNoteId]         = useState<string | null>(null);
  const [filter, setFilter]                     = useState("");
  const [activeTagId, setActiveTagId]           = useState<string | null>(null);
  const [prdModalOpen, setPrdModalOpen]         = useState(false);
  const [moveNoteId, setMoveNoteId]             = useState<string | null>(null);
  const [moveFolderPath, setMoveFolderPath]     = useState<string | null>(null);
  const [showArchivedNotes, setShowArchivedNotes] = useState(false);
  const [deleteNoteId, setDeleteNoteId]         = useState<string | null>(null);
  const [newFolderOpen, setNewFolderOpen]        = useState(false);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);

  // ── Resizable sidebar ──────────────────────────────────────────────────────────
  const sidebarRef = useRef<HTMLDivElement>(null);
  const sidebarDividerRef = useRef<HTMLDivElement>(null);

  useResizableDivider(sidebarDividerRef, {
    axis: "x",
    startSize: () => sidebarRef.current?.offsetWidth ?? 0,
    onMove: (delta, start) => {
      const next = Math.min(MAX_NOTES_SIDEBAR_WIDTH, Math.max(MIN_NOTES_SIDEBAR_WIDTH, start + delta));
      if (sidebarRef.current) sidebarRef.current.style.width = `${next}px`;
    },
    onEnd: () => { if (sidebarRef.current) setNotesSidebarWidth(sidebarRef.current.offsetWidth); },
  });

  // Folder collapse state is persisted per-project in the store (keyed by
  // `${projectId}:${lowercasedPath}`). Derive a plain-path map for the ACTIVE
  // project so FolderTreeNode can keep looking up by node.path unchanged.
  // Presence = collapsed; absence = expanded (folders default open).
  const collapsedFolders = useMemo(() => {
    if (!activeProjectId) return {} as Record<string, boolean>;
    const prefix = `${activeProjectId}:`;
    const out: Record<string, boolean> = {};
    for (const [key, val] of Object.entries(notesCollapsedFolders)) {
      if (val && key.startsWith(prefix)) out[key.slice(prefix.length)] = true;
    }
    return out;
  }, [notesCollapsedFolders, activeProjectId]);

  // ⌘F / Ctrl+F — find inside the open note (edit + read mode); with no note
  // open it focuses the sidebar filter. ⌥⌘F / Ctrl+Alt+F always focuses the filter.
  // ⌘. / Ctrl+. — toggle distraction-free mode (works from anywhere in the view).
  const filterInputRef = useRef<HTMLInputElement>(null);
  const hasActiveNoteRef = useRef(false);
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.code === "KeyF") {
        e.preventDefault();
        if (hasActiveNoteRef.current && !e.altKey) {
          requestNoteFind(null);
        } else {
          filterInputRef.current?.focus();
          filterInputRef.current?.select();
        }
      } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key === ".") {
        e.preventDefault();
        toggleNotesFullscreen();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [toggleNotesFullscreen]);

  // "Move to folder" for a specific note
  const [folderMoveNoteId, setFolderMoveNoteId]  = useState<string | null>(null);
  const [, setFolderMoveDest]       = useState("");

  // Drag-and-drop: note → folder, and folder → folder (reparent subtree)
  const {
    dropTarget, isDragging,
    handleNoteDragStart, handleNoteDragEnd,
    handleFolderDragStart, handleFolderDragEndSource,
    handleFolderDragOver, handleFolderDragLeave, handleFolderDrop, handleRootDragOver,
  } = useNotesDragDrop({ activeProjectId, moveNoteToFolder, moveFolder });

  // Subscribe to allNotes directly so this component re-renders when note
  // content changes (e.g. while typing). The selector functions are stable
  // references and don't trigger re-renders on content updates.
  const notes         = useMemo(
    () => activeProjectId ? withoutPersonaNotes(getProjectNotes(activeProjectId), hiddenPersona) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeProjectId, allNotes, hiddenPersona],
  );
  const archivedNotes = useMemo(
    () => activeProjectId ? withoutPersonaNotes(getArchivedProjectNotes(activeProjectId), hiddenPersona) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeProjectId, allNotes, hiddenPersona],
  );
  const templates = useMemo(
    () => activeProjectId ? getProjectTemplates(activeProjectId) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeProjectId, allNotes],
  );
  const workspaceProjects = useMemo(
    () => activeWorkspaceId ? getWorkspaceProjects(activeWorkspaceId) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeWorkspaceId, allNotes],
  );
  // Templates are shared across the workspace: this project's first, then the rest.
  const workspaceTemplates = useMemo(() => {
    if (!activeProjectId) return [];
    const projectIds = new Set(workspaceProjects.map((p) => p.id));
    const all = allNotes.filter((n) => n.type === "template" && !n.archivedAt && projectIds.has(n.projectId));
    return orderTemplatesForProject(all, activeProjectId);
  }, [allNotes, workspaceProjects, activeProjectId]);
  const projectNameById = useMemo(
    () => new Map(workspaceProjects.map((p) => [p.id, p.name])),
    [workspaceProjects],
  );
  const [showTemplates, setShowTemplates] = useState(true);
  const projectTags = useMemo(() => {
    const tagIds = [...new Set(notes.flatMap((n) => n.tagIds))];
    return tagIds.map((id) => getTagById(id)).filter(Boolean) as import("@/types").Tag[];
  }, [notes, getTagById]);
  const sortedProjectTags = useMemo(() => sortTagsByUsage(projectTags, notes), [projectTags, notes]);
  const [tagsExpanded, setTagsExpanded] = useState(false);
  // Show the most-used tags first, capped to a compact row. If the active filter
  // tag falls outside the cap it is promoted into view so the selection stays visible.
  const shownProjectTags = useMemo(() => {
    if (tagsExpanded) return sortedProjectTags;
    const base = sortedProjectTags.slice(0, TAG_FILTER_CAP);
    if (activeTagId && !base.some((t) => t.id === activeTagId)) {
      const active = sortedProjectTags.find((t) => t.id === activeTagId);
      if (active) base.push(active);
    }
    return base;
  }, [sortedProjectTags, tagsExpanded, activeTagId]);
  const shownProjectTagIds = new Set(shownProjectTags.map((t) => t.id));
  const hiddenProjectTags = sortedProjectTags.filter((t) => !shownProjectTagIds.has(t.id));

  const filtered   = useNoteFilter(notes, filter, activeTagId, activeProjectId);
  const filteredTemplates = useNoteFilter(templates, filter, activeTagId, activeProjectId);
  // Resolve the active note across notes and templates (templates are excluded
  // from `notes`, but a just-saved/opened template can be the active id), then
  // fall back to the first note.
  const activeNote = notes.find((n) => n.id === activeNoteId)
    ?? templates.find((n) => n.id === activeNoteId)
    ?? (activeNoteId && hiddenPersona.has(activeNoteId) ? allNotes.find((n) => n.id === activeNoteId && n.projectId === activeProjectId) : undefined)
    ?? notes[0]
    ?? null;
  // Only an editor-backed note can consume a find request (⌘F handler above).
  useEffect(() => { hasActiveNoteRef.current = activeNote !== null; }, [activeNote]);

  // Ids of notes with unseen external changes ("What's new" marks). Memoized
  // as a Set so memoized row components keep referential stability.
  const changedNoteIds = useMemo(
    () => new Set(Object.keys(noteChangeMarks)),
    [noteChangeMarks],
  );

  // Folder tree — only built when not filtering
  const isFiltering = !!(filter || activeTagId);
  const { rootNotes, folders: folderTree } = useMemo(
    () => isFiltering ? { rootNotes: filtered, folders: [] as FolderNode[] } : buildFolderTree(notes),
    [notes, isFiltering, filtered],
  );

  // Auto-select first note / newly created note in a single unified effect.
  // Merging the two previous competing effects eliminates the race where both
  // could fire in the same render cycle and produce two setState calls.
  const prevNoteIdsRef = useRef<string[]>(notes.map((n) => n.id));
  const prevHiddenRef = useRef(hiddenPersona);
  useEffect(() => {
    const prevIds = prevNoteIdsRef.current;
    // Showing/hiding persona notes grows or shrinks the list without anything being created.
    const visibilityChanged = prevHiddenRef.current !== hiddenPersona;
    prevHiddenRef.current = hiddenPersona;
    if (notes.length > prevIds.length && !visibilityChanged) {
      // A new note was added — select the id that wasn't there before, rather
      // than assuming it sorted to index 0 (pinned notes can sort ahead of it).
      const prevSet = new Set(prevIds);
      const added = notes.find((n) => !prevSet.has(n.id));
      setActiveNoteId((added ?? notes[0]).id);
    } else if (!activeNoteId && notes.length > 0) {
      // No active note yet — select the first one
      setActiveNoteId(notes[0].id);
    }
    prevNoteIdsRef.current = notes.map((n) => n.id);
  }, [notes, activeNoteId, hiddenPersona]);

  function handleCreateNote(inFolder = "") {
    if (!activeProjectId) return;
    // Pass folder directly to createNote so the IPC create call already
    // carries the folder — avoids a separate moveToFolder IPC round-trip
    // and the race window it creates.
    const note = createNote(activeProjectId, "Untitled Note", "note", inFolder);
    setActiveNoteId(note.id);
    setMobileShowEditor(true);
    // Reveal in hierarchy: expand ancestor folders and scroll into view
    if (inFolder) {
      const parts = inFolder.split("/").filter(Boolean);
      let path = "";
      for (const part of parts) {
        path = path ? `${path}/${part}` : part;
        setNotesFolderCollapsed(activeProjectId, path, false);
      }
    }
    // Ensure the tree has rendered the new row before scrolling
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = sidebarRef.current?.querySelector(`[data-note-id="${CSS.escape(note.id)}"]`);
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      });
    });
  }

  function handleMoveNoteToFolder(noteId: string, folder: string) {
    moveNoteToFolder(noteId, folder);
    setFolderMoveNoteId(null);
    setFolderMoveDest("");
  }

  const toggleFolder = useCallback((folderPath: string) => {
    if (activeProjectId) toggleNotesFolder(activeProjectId, folderPath);
  }, [activeProjectId, toggleNotesFolder]);

  // Instantiate a new note from a template: substitute {{vars}} and create a
  // normal note (type="note"). No live link back — templates are a starting point.
  async function handleNewFromTemplate(template: Note) {
    if (!activeProjectId) return;
    // Template bodies load lazily (Electron) — never instantiate an empty one.
    const templateBody = template.content ?? (await loadNoteBody(template.id));
    if (templateBody === undefined) return; // load failed — don't create an empty note
    const now = new Date();
    const title = defaultTitleFromTemplate(templateDisplayName(template.title), { now });
    const content = instantiateTemplate(templateBody, { title, now });
    const note = createNote(activeProjectId, title, "note");
    updateNote(note.id, {
      content,
      contentText: excerptFor(content),
      tagIds: template.tagIds ?? [],
    });
    setActiveNoteId(note.id);
    setMobileShowEditor(true);
  }

  // Turn the active note into a reusable template (type="template").
  async function handleSaveAsTemplate(note: Note) {
    if (!activeProjectId) return;
    const body = note.content ?? (await loadNoteBody(note.id));
    if (body === undefined) return; // load failed — don't save an empty template
    const title = /^Template:/i.test(note.title) ? note.title : `Template: ${note.title}`;
    const tpl = createNote(activeProjectId, title, "template");
    updateNote(tpl.id, {
      content: body,
      contentText: note.contentText ?? "",
      tagIds: note.tagIds ?? [],
    });
    setActiveNoteId(tpl.id);
    setMobileShowEditor(true);
  }

  // Start a blank template in this project and open it for editing.
  function handleCreateTemplate() {
    if (!activeProjectId) return;
    const tpl = createNote(activeProjectId, "Template: Untitled", "template");
    setActiveNoteId(tpl.id);
    setShowTemplates(true);
    setMobileShowEditor(true);
  }

  // ⌘N global shortcut — use a ref so the handler always sees the latest
  // handleCreateNote without needing to re-register the listener on every render.
  const handleCreateNoteRef = useRef(handleCreateNote);
  useEffect(() => { handleCreateNoteRef.current = handleCreateNote; });
  useEffect(() => {
    const handler = () => handleCreateNoteRef.current();
    window.addEventListener("cairn:new-note", handler);
    return () => window.removeEventListener("cairn:new-note", handler);
  }, []);

  // Deep-link from search/overview: select the note, reveal + expand its folder
  // in the sidebar tree, and scroll it into view. Any collapsed ancestor folder
  // is expanded so the note is actually visible in the hierarchy.
  useEffect(() => {
    const handler = (e: Event) => {
      const { noteId } = (e as CustomEvent).detail;
      setActiveNoteId(noteId);
      setMobileShowEditor(true);
      // A deep link should land on the note in the normal tree — clear any
      // filter/tag so it isn't hidden.
      setFilter("");
      setActiveTagId(null);

      const note = notes.find((n) => n.id === noteId);
      if (note && note.folder && activeProjectId) {
        // Expand every ancestor folder (setNotesFolderCollapsed(false) is
        // idempotent — collapsed folders open, open ones stay open).
        const parts = note.folder.split("/").filter(Boolean);
        let path = "";
        for (const part of parts) {
          path = path ? `${path}/${part}` : part;
          setNotesFolderCollapsed(activeProjectId, path, false);
        }
      }

      // Wait a couple of frames so the tree re-renders with the expanded
      // folders (and the note's row exists) before scrolling it into view.
      const scroll = () => {
        const el = sidebarRef.current?.querySelector(`[data-note-id="${CSS.escape(noteId)}"]`);
        el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      };
      requestAnimationFrame(() => requestAnimationFrame(scroll));
    };
    window.addEventListener("cairn:select-note", handler);
    return () => window.removeEventListener("cairn:select-note", handler);
  }, [setNotesFolderCollapsed, notes, activeProjectId]);

  // Deep-link from graph: filter by tag
  useEffect(() => {
    const handler = (e: Event) => {
      const { tagId } = (e as CustomEvent).detail;
      setActiveTagId(tagId);
    };
    window.addEventListener("cairn:filter-by-tag", handler);
    return () => window.removeEventListener("cairn:filter-by-tag", handler);
  }, []);

  const handleDelete = useCallback((noteId: string) => {
    deleteNote(noteId);
    setDeleteNoteId(null);
    if (activeNoteId === noteId) setActiveNoteId(notes.filter((n) => n.id !== noteId)[0]?.id ?? null);
  }, [deleteNote, activeNoteId, notes]);
  const deleteTarget = deleteNoteId
    ? notes.find((n) => n.id === deleteNoteId) ?? templates.find((n) => n.id === deleteNoteId) ?? archivedNotes.find((n) => n.id === deleteNoteId)
    : undefined;

  const handleArchive = useCallback((noteId: string) => {
    archiveNote(noteId);
    if (activeNoteId === noteId) setActiveNoteId(notes.filter((n) => n.id !== noteId)[0]?.id ?? null);
  }, [archiveNote, activeNoteId, notes]);

  function handleMoveToProject(noteId: string, targetProjectId: string) {
    moveNoteToProject(noteId, targetProjectId);
    if (activeNoteId === noteId) setActiveNoteId(notes.filter((n) => n.id !== noteId)[0]?.id ?? null);
    setMoveNoteId(null);
  }

  function handleMoveFolderToProject(folderPath: string, targetProjectId: string) {
    if (!activeProjectId) return;
    const inFolder = (n: Note) => n.folder === folderPath || n.folder.startsWith(`${folderPath}/`);
    moveFolderToProject(activeProjectId, folderPath, targetProjectId);
    if (activeNote && inFolder(activeNote)) setActiveNoteId(notes.find((n) => !inFolder(n))?.id ?? null);
    setMoveFolderPath(null);
  }

  // Stable per-note callbacks for NoteListItem — keyed on note.id to keep
  // React.memo effective. These are defined per-note at render time but each
  // callback identity is stable across re-renders of NotesView as long as the
  // relevant note ID and the handler dependencies don't change.
  const handleNoteClick        = useCallback((id: string) => {
    setActiveNoteId(id);
    setMobileShowEditor(true);
  }, []);
  const handleNotePin          = useCallback((note: Note) => updateNote(note.id, { isPinned: !note.isPinned }), [updateNote]);
  const handleNoteDelete       = useCallback((note: Note) => setDeleteNoteId(note.id), []);
  const handleNoteArchive      = useCallback((note: Note) => handleArchive(note.id), [handleArchive]);
  const handleNoteMove         = useCallback((note: Note) => setMoveNoteId(note.id), []);
  const handleNoteMoveToFolder = useCallback((note: Note) => setFolderMoveNoteId(note.id), []);
  const handleNoteReveal       = useCallback((note: Note) => revealNote(note.id, note.projectId), [revealNote]);

  const noteHandlers = useMemo(() => ({
    onNoteClick: handleNoteClick,
    onNotePin: handleNotePin,
    onNoteDelete: handleNoteDelete,
    onNoteArchive: handleNoteArchive,
    onNoteMove: handleNoteMove,
    onNoteMoveToFolder: handleNoteMoveToFolder,
    onNoteReveal: handleNoteReveal,
    onNoteDragStart: handleNoteDragStart,
    onNoteDragEnd: handleNoteDragEnd,
  }), [handleNoteClick, handleNotePin, handleNoteDelete, handleNoteArchive, handleNoteMove, handleNoteMoveToFolder, handleNoteReveal, handleNoteDragStart, handleNoteDragEnd]);

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Notes list — hidden in distraction-free mode at the desktop breakpoint only;
          mobile visibility stays governed by mobileShowEditor (Back restores the list). */}
      <div ref={sidebarRef} className={cn("flex-shrink-0 border-r border-[var(--border)] flex flex-col bg-[var(--surface)] relative", mobileShowEditor ? "hidden" : "flex", (notesFullscreen && activeNote) ? "md:hidden" : "md:flex")} style={{ width: `${notesSidebarWidth}px` }}>
        <NotesSidebarHeader
          aiEnabled={aiEnabled}
          onOpenPrd={() => setPrdModalOpen(true)}
          onNewFolder={() => setNewFolderOpen(true)}
          onNewNote={() => handleCreateNote()}
          workspaceTemplates={workspaceTemplates}
          activeProjectId={activeProjectId}
          projectNameById={projectNameById}
          activeNote={activeNote}
          onNewFromTemplate={handleNewFromTemplate}
          onSaveAsTemplate={handleSaveAsTemplate}
          onCreateTemplate={handleCreateTemplate}
        />

        <NotesFilterBar
          filterInputRef={filterInputRef}
          filter={filter}
          onFilterChange={setFilter}
          personaNoteCount={personaNoteIds.length}
          showPersonaNotes={showPersonaNotes}
          onShowPersonaNotesChange={setShowPersonaNotes}
          projectTagCount={projectTags.length}
          shownProjectTags={shownProjectTags}
          hiddenProjectTags={hiddenProjectTags}
          activeTagId={activeTagId}
          onTagClick={(tagId) => setActiveTagId(activeTagId === tagId ? null : tagId)}
          tagsExpanded={tagsExpanded}
          onTagsExpandedChange={setTagsExpanded}
        />

        <NotesListBody
          notes={notes}
          archivedNotes={archivedNotes}
          filtered={filtered}
          filteredTemplates={filteredTemplates}
          isFiltering={isFiltering}
          folderTree={folderTree}
          rootNotes={rootNotes}
          collapsedFolders={collapsedFolders}
          changedNoteIds={changedNoteIds}
          activeNoteId={activeNote?.id}
          templates={templates}
          showTemplates={showTemplates}
          onShowTemplatesChange={setShowTemplates}
          showArchivedNotes={showArchivedNotes}
          onShowArchivedNotesChange={setShowArchivedNotes}
          onCreateNote={() => handleCreateNote()}
          onCreateTemplate={handleCreateTemplate}
          onRestoreNote={restoreNote}
          onRequestDelete={setDeleteNoteId}
          onToggleFolder={toggleFolder}
          onCreateInFolder={(folder) => handleCreateNote(folder)}
          onMoveFolderToProject={setMoveFolderPath}
          noteHandlers={noteHandlers}
          dropTarget={dropTarget}
          onFolderDragStart={handleFolderDragStart}
          onFolderDragEndSource={handleFolderDragEndSource}
          onFolderDragOver={handleFolderDragOver}
          onFolderDragLeave={handleFolderDragLeave}
          onFolderDrop={handleFolderDrop}
        />

        {/* Move-to-root drop zone — pinned to the bottom of the panel, shown only
            while dragging a note/folder within THIS project (not a cross-project
            drag). Sits above the New-note footer as a flex-shrink-0 sibling so it
            never scrolls with the list. */}
        {!isFiltering && folderTree.length > 0 && isDragging && (
          <div
            className={cn(
              "flex-shrink-0 mx-2 mb-1 px-3 py-2 rounded text-xs text-center transition-colors border border-dashed",
              dropTarget === "__root__"
                ? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_12%,transparent)] text-[var(--accent)]"
                : "border-[var(--border)] text-[var(--text-tertiary)]",
            )}
            onDragOver={(e) => { e.preventDefault(); handleRootDragOver(); }}
            onDragLeave={handleFolderDragLeave}
            onDrop={(e) => { e.preventDefault(); handleFolderDrop(""); }}
          >
            Move to root
          </div>
        )}

        {/* Footer */}
        <div className="p-2 border-t border-[var(--border)]">
          <Button variant="ghost" size="sm" className="w-full justify-start" onClick={() => handleCreateNote()}>
            <Plus size={12} /><span className="text-xs">New note</span>
          </Button>
        </div>

        {/* Drag-to-resize handle — sits on the right edge of the sidebar.
            Washes to a 50% accent glow on hover to match every other resize
            handle in the app (PreviewPane / chat / agent). */}
        <div
          ref={sidebarDividerRef}
          className="absolute right-0 top-0 h-full w-1 flex-shrink-0 cursor-col-resize z-10 select-none hidden md:block hover:bg-[color-mix(in_srgb,var(--accent)_50%,transparent)] transition-colors"
          style={{ marginRight: -2 }}
          aria-hidden
        />
      </div>

      {/* Editor pane */}
      <div data-tutorial="notes-editor" className={cn("flex-1 min-w-0 flex flex-col overflow-hidden", mobileShowEditor ? "flex" : "hidden md:flex")}>
        {activeNote ? (
          <NoteEditor
            note={activeNote}
            onBack={() => setMobileShowEditor(false)}
            onNewFromTemplate={activeNote.type === "template" ? () => handleNewFromTemplate(activeNote) : undefined}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="text-center">
              <FileText size={32} className="mx-auto mb-3 text-[var(--text-tertiary)] opacity-30" />
              <p className="text-sm text-[var(--text-tertiary)]">Select a note or create a new one</p>
              <div className="flex items-center gap-2 mt-4 justify-center">
                <Button variant="accent" size="sm" onClick={() => handleCreateNote()}><Plus size={13} /> New note</Button>
                {aiEnabled && <Button variant="ghost" size="sm" onClick={() => setPrdModalOpen(true)}><Wand2 size={13} /> Generate PRD</Button>}
              </div>
            </div>
          </div>
        )}
      </div>

      {prdModalOpen && activeProjectId && activeWorkspaceId && (
        <PrdModal projectId={activeProjectId} workspaceId={activeWorkspaceId} onClose={() => setPrdModalOpen(false)} />
      )}

      {moveNoteId && (
        <MoveNoteModal
          workspaceProjects={workspaceProjects}
          activeProjectId={activeProjectId}
          onMove={(pid) => handleMoveToProject(moveNoteId, pid)}
          onClose={() => setMoveNoteId(null)}
        />
      )}

      {moveFolderPath && activeProjectId && (
        <MoveNoteModal
          workspaceProjects={workspaceProjects}
          activeProjectId={activeProjectId}
          onMove={(pid) => handleMoveFolderToProject(moveFolderPath, pid)}
          onClose={() => setMoveFolderPath(null)}
        />
      )}

      {/* New folder dialog */}
      {newFolderOpen && (
        <FolderPickerDialog
          folderTree={folderTree}
          mode="create"
          onSelect={(path) => {
            handleCreateNote(path);
            if (activeProjectId) setNotesFolderCollapsed(activeProjectId, path, false);
            setNewFolderOpen(false);
          }}
          onClose={() => setNewFolderOpen(false)}
        />
      )}

      {/* Move note to folder dialog */}
      {folderMoveNoteId && (
        <FolderPickerDialog
          folderTree={folderTree}
          mode="move"
          currentFolder={notes.find((n) => n.id === folderMoveNoteId)?.folder ?? ""}
          onSelect={(fp) => { handleMoveNoteToFolder(folderMoveNoteId, fp); }}
          onClose={() => { setFolderMoveNoteId(null); setFolderMoveDest(""); }}
        />
      )}

      <DeleteNoteDialog
        open={!!deleteNoteId}
        isTemplate={deleteTarget?.type === "template"}
        targetTitle={deleteTarget?.title ?? "This note"}
        onClose={() => setDeleteNoteId(null)}
        onConfirm={() => deleteNoteId && handleDelete(deleteNoteId)}
      />
     </div>
   );
 }
