"use client";

import React, { useState, useEffect, useRef, useCallback, useMemo, Fragment } from "react";
import {
  FileText, Plus, Search, Wand2,
  FolderPlus, LayoutTemplate,
  ChevronDown, ChevronRight, Trash2, X,
} from "lucide-react";
import { requestNoteFind } from "@/lib/note-find";
import { useHiddenPersonaIds, withoutPersonaNotes } from "@/lib/persona-notes";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { MIN_NOTES_SIDEBAR_WIDTH, MAX_NOTES_SIDEBAR_WIDTH } from "@/store/slices/ui";
import { Tooltip } from "@/components/ui/tooltip";
import { NoteEditor } from "./note-editor";
import { PrdModal } from "./notes-view/PrdModal";
import { MoveNoteModal } from "./notes-view/MoveNoteModal";
import { useNoteFilter } from "./notes-view/useNoteFilter";
import { buildFolderTree, type FolderNode } from "./notes-view/buildFolderTree";
import { NoteListItems } from "./notes-view/NoteListItems";
import { ArchivedNoteListItem } from "./notes-view/ArchivedNoteListItem";
import { FolderTreeNode } from "./notes-view/FolderTreeNode";
import { sortTagsByUsage } from "@/lib/tag-utils";
import { OverflowPill } from "@/components/ui/overflow-pill";
import { FolderPickerDialog } from "./notes-view/FolderPickerDialog";
import { instantiateTemplate, defaultTitleFromTemplate, templateDisplayName, orderTemplatesForProject } from "../../../shared/notes/templates";
import type { Note } from "@/types";
import { DialogClose } from "@/components/ui/dialog";
import { ModalShell } from "@/components/ui/modal-shell";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { excerptFor } from "@/lib/note-text";
import { useResizableDivider } from "@/hooks/useResizableDivider";
import { IconButton } from "@/components/ui/icon-button";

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
  const dragNoteIdRef = useRef<string | null>(null);
  const dragFolderPathRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget]              = useState<string | null>(null); // folder path or "__root__"
  const [isDragging, setIsDragging]              = useState(false);

  const handleNoteDragStart = useCallback((noteId: string) => {
    dragNoteIdRef.current = noteId;
    dragFolderPathRef.current = null;
    setIsDragging(true);
  }, []);

  const handleNoteDragEnd = useCallback(() => {
    dragNoteIdRef.current = null;
    setDropTarget(null);
    setIsDragging(false);
  }, []);

  const handleFolderDragStart = useCallback((folderPath: string) => {
    dragFolderPathRef.current = folderPath;
    dragNoteIdRef.current = null;
    setIsDragging(true);
  }, []);

  const handleFolderDragEndSource = useCallback(() => {
    dragFolderPathRef.current = null;
    setDropTarget(null);
    setIsDragging(false);
  }, []);

  const handleFolderDragOver = useCallback((folderPath: string) => {
    // Don't highlight a folder as a drop target when dragging it onto itself
    // or into one of its own descendants (an illegal reparent).
    const dragged = dragFolderPathRef.current;
    if (dragged && (folderPath === dragged || folderPath.startsWith(`${dragged}/`))) {
      setDropTarget(null);
      return;
    }
    setDropTarget(folderPath);
  }, []);

  const handleFolderDragLeave = useCallback(() => {
    setDropTarget(null);
  }, []);

  const handleFolderDrop = useCallback((folderPath: string) => {
    const folderPathDragged = dragFolderPathRef.current;
    if (folderPathDragged && activeProjectId) {
      // folderPath is the DESTINATION folder ("" = root). Reparent the dragged
      // subtree so it lives inside the destination folder.
      moveFolder(activeProjectId, folderPathDragged, folderPath);
    } else {
      const noteId = dragNoteIdRef.current;
      if (noteId) moveNoteToFolder(noteId, folderPath);
    }
    dragNoteIdRef.current = null;
    dragFolderPathRef.current = null;
    setDropTarget(null);
    setIsDragging(false);
  }, [moveNoteToFolder, moveFolder, activeProjectId]);

  // Belt-and-suspenders drag-state reset. The source element's onDragEnd is the
  // primary reset, but when a note/folder is dropped onto ANOTHER project it is
  // moved out of this project's list and its DOM node unmounts mid-drag — so its
  // onDragEnd never fires and the pinned "Move to root" zone would linger. A
  // document-level dragend/drop listener (active only while dragging) clears the
  // local drag UI regardless of which element ended the drag.
  useEffect(() => {
    if (!isDragging) return;
    const reset = () => {
      dragNoteIdRef.current = null;
      dragFolderPathRef.current = null;
      setDropTarget(null);
      setIsDragging(false);
    };
    document.addEventListener("dragend", reset);
    document.addEventListener("drop", reset);
    return () => {
      document.removeEventListener("dragend", reset);
      document.removeEventListener("drop", reset);
    };
  }, [isDragging]);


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

  return (
    <div className="flex flex-1 min-h-0 overflow-hidden">
      {/* Notes list — hidden in distraction-free mode at the desktop breakpoint only;
          mobile visibility stays governed by mobileShowEditor (Back restores the list). */}
      <div ref={sidebarRef} className={cn("flex-shrink-0 border-r border-[var(--border)] flex flex-col bg-[var(--surface)] relative", mobileShowEditor ? "hidden" : "flex", (notesFullscreen && activeNote) ? "md:hidden" : "md:flex")} style={{ width: `${notesSidebarWidth}px` }}>
        {/* Header */}
        <div className="flex items-center justify-between px-3 h-pane-header border-b border-[var(--border)] flex-shrink-0">
          <span className="text-xs font-medium text-[var(--text-secondary)]">Notes</span>
          <div className="flex items-center gap-0.5">
            {aiEnabled && (
              <Tooltip content="Generate PRD with AI">
                <Button variant="ghost" size="icon" aria-label="Generate PRD with AI" onClick={() => setPrdModalOpen(true)}>
                  <Wand2 size={13} />
                </Button>
              </Tooltip>
            )}
            <Tooltip content="New folder">
              <Button variant="ghost" size="icon" onClick={() => setNewFolderOpen(true)}><FolderPlus size={13} /></Button>
            </Tooltip>
            <Tooltip content="New note">
              <Button variant="ghost" size="icon" onClick={() => handleCreateNote()}><Plus size={14} /></Button>
            </Tooltip>
            <DropdownMenu>
              <Tooltip content="New from template">
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon"><LayoutTemplate size={13} /></Button>
                </DropdownMenuTrigger>
              </Tooltip>
              <DropdownMenuContent align="end" className="w-60 max-h-[60vh] overflow-y-auto">
                {workspaceTemplates.length === 0 ? (
                  <div className="px-2 py-1.5 text-xs text-[var(--text-tertiary)]">No templates yet</div>
                ) : (
                  workspaceTemplates.map((t, i) => {
                    const own = t.projectId === activeProjectId;
                    const prev = workspaceTemplates[i - 1];
                    const groupStart = !own && (!prev || prev.projectId !== t.projectId);
                    return (
                      <Fragment key={t.id}>
                        {groupStart && (
                          <>
                            {i > 0 && <DropdownMenuSeparator />}
                            <DropdownMenuLabel>
                              From {projectNameById.get(t.projectId) ?? "another project"}
                            </DropdownMenuLabel>
                          </>
                        )}
                        <DropdownMenuItem onClick={() => handleNewFromTemplate(t)} className="flex items-center gap-2 text-xs">
                          <LayoutTemplate size={11} />
                          <span className="truncate">{templateDisplayName(t.title)}</span>
                        </DropdownMenuItem>
                      </Fragment>
                    );
                  })
                )}
                <DropdownMenuSeparator />
                {activeNote && activeNote.type === "note" && (
                  <DropdownMenuItem onClick={() => handleSaveAsTemplate(activeNote)} className="flex items-center gap-2 text-xs">
                    <Plus size={11} />Save current note as template
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={handleCreateTemplate} className="flex items-center gap-2 text-xs">
                  <Plus size={11} />New blank template
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Search + tag filter */}
        <div className="px-2 py-2 border-b border-[var(--border-subtle)]">
          <div className="relative">
            <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-tertiary)]" />
            <input ref={filterInputRef} type="text" value={filter} onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter notes..."
              className="w-full pl-7 pr-7 py-1.5 text-xs rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]" />
            {filter && (
              <IconButton
                label="Clear filter"
                onClick={() => setFilter("")}
                className="size-auto absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]"
              >
                <X size={12} />
              </IconButton>
            )}
          </div>
          {personaNoteIds.length > 0 && (
            <button
              type="button"
              role="switch"
              aria-checked={showPersonaNotes}
              onClick={() => setShowPersonaNotes(!showPersonaNotes)}
              className="mt-1.5 flex w-full items-center justify-between gap-2 rounded px-0.5 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span>Show people&apos;s notes</span>
              <span
                aria-hidden
                className={cn(
                  "h-3.5 w-6 rounded-full p-0.5 transition-colors",
                  showPersonaNotes ? "bg-[var(--accent)]" : "bg-[var(--surface-3)]",
                )}
              >
                <span className={cn("block size-2.5 rounded-full bg-[var(--background)] transition-transform", showPersonaNotes && "translate-x-2.5")} />
              </span>
            </button>
          )}
          {projectTags.length > 0 && (
            <div className="mt-1.5">
              <div className="flex items-center justify-between mb-1 px-0.5">
                <span className="text-xs text-[var(--text-tertiary)]">Tags</span>
                {hiddenProjectTags.length > 0 && (
                  <button
                    onClick={() => setTagsExpanded((v) => !v)}
                    className="text-2xs text-[var(--accent)] hover:underline transition-colors"
                  >
                    {tagsExpanded ? "Show less" : `Show all ${projectTags.length}`}
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1">
                {shownProjectTags.map((tag) => (
                  <button key={tag.id} onClick={() => setActiveTagId(activeTagId === tag.id ? null : tag.id)}
                    className={cn("flex items-center gap-1 px-1.5 py-0.5 rounded text-xs border transition-colors",
                      activeTagId === tag.id
                        ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-dim)]"
                        : "border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]")}>
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: tag.color }} />
                    {tag.name}
                  </button>
                ))}
                {hiddenProjectTags.length > 0 && (
                  <OverflowPill
                    count={hiddenProjectTags.length}
                    names={hiddenProjectTags.map((t) => t.name)}
                    onClick={() => setTagsExpanded(true)}
                  />
                )}
              </div>
            </div>
          )}
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto py-1">
          {notes.length === 0 && archivedNotes.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="No notes yet"
              action={
                <Button variant="ghost" size="xs" onClick={() => handleCreateNote()} className="text-[var(--accent)]">
                  Create one
                </Button>
              }
              className="py-8"
            />
          ) : isFiltering ? (
            // Flat filtered list
            filtered.length === 0 ? (
              filteredTemplates.length > 0 ? null : <EmptyState title="No matching notes" className="py-8" />
            ) : (
              <NoteListItems
                notes={filtered}
                activeNoteId={activeNote?.id}
                changedNoteIds={changedNoteIds}
                onNoteClick={handleNoteClick}
                onNotePin={handleNotePin}
                onNoteDelete={handleNoteDelete}
                onNoteArchive={handleNoteArchive}
                onNoteMove={handleNoteMove}
                onNoteMoveToFolder={handleNoteMoveToFolder}
                onNoteReveal={handleNoteReveal}
                onNoteDragStart={handleNoteDragStart}
                onNoteDragEnd={handleNoteDragEnd}
              />
            )
          ) : (
            // Folder tree
            <>
              {/* Folder nodes */}
              {folderTree.map((node) => (
                <FolderTreeNode
                  key={node.path}
                  node={node}
                  activeNoteId={activeNote?.id ?? null}
                  collapsed={collapsedFolders}
                  changedNoteIds={changedNoteIds}
                  onToggle={toggleFolder}
                   onNoteClick={handleNoteClick}
                  onNotePin={handleNotePin}
                  onNoteDelete={handleNoteDelete}
                  onNoteArchive={handleNoteArchive}
                  onNoteMove={handleNoteMove}
                  onNoteMoveToFolder={handleNoteMoveToFolder}
                  onNoteReveal={handleNoteReveal}
                  onCreateInFolder={(folder) => handleCreateNote(folder)}
                  onMoveFolderToProject={setMoveFolderPath}
                  dropTarget={dropTarget}
                  onNoteDragStart={handleNoteDragStart}
                  onNoteDragEnd={handleNoteDragEnd}
                  onFolderDragStart={handleFolderDragStart}
                  onFolderDragEndSource={handleFolderDragEndSource}
                  onFolderDragOver={handleFolderDragOver}
                  onFolderDragLeave={handleFolderDragLeave}
                  onFolderDrop={handleFolderDrop}
                />
              ))}
              {/* Root notes (no folder) */}
              <NoteListItems
                notes={rootNotes}
                activeNoteId={activeNote?.id}
                changedNoteIds={changedNoteIds}
                onNoteClick={handleNoteClick}
                onNotePin={handleNotePin}
                onNoteDelete={handleNoteDelete}
                onNoteArchive={handleNoteArchive}
                onNoteMove={handleNoteMove}
                onNoteMoveToFolder={handleNoteMoveToFolder}
                onNoteReveal={handleNoteReveal}
                onNoteDragStart={handleNoteDragStart}
                onNoteDragEnd={handleNoteDragEnd}
              />
            </>
          )}

          {/* Templates — this project's, edited like any note */}
          {(!isFiltering || filteredTemplates.length > 0) && (
            <div className="mt-1 border-t border-[var(--border-subtle)]">
              <div className="flex items-center">
                <button onClick={() => setShowTemplates((v) => !v)}
                  className="flex flex-1 items-center gap-1.5 px-3 py-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors">
                  {showTemplates ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                  Templates{templates.length > 0 && <span className="font-mono text-2xs">{templates.length}</span>}
                </button>
                <IconButton label="New template" onClick={handleCreateTemplate} className="mr-1.5 text-[var(--text-tertiary)]">
                  <Plus size={12} />
                </IconButton>
              </div>
              {(showTemplates || isFiltering) && (templates.length === 0 ? (
                <p className="px-3 pb-2 text-xs text-[var(--text-tertiary)]">
                  Save any note as a template from the template menu, or start one with +. Templates are shared with your other projects.
                </p>
              ) : (
                <NoteListItems
                  notes={isFiltering ? filteredTemplates : templates}
                  activeNoteId={activeNote?.id}
                  changedNoteIds={changedNoteIds}
                  onNoteClick={handleNoteClick}
                  onNotePin={handleNotePin}
                  onNoteDelete={handleNoteDelete}
                  onNoteArchive={handleNoteArchive}
                  onNoteMove={handleNoteMove}
                  onNoteMoveToFolder={handleNoteMoveToFolder}
                  onNoteReveal={handleNoteReveal}
                  onNoteDragStart={handleNoteDragStart}
                  onNoteDragEnd={handleNoteDragEnd}
                />
              ))}
            </div>
          )}

          {/* Archived notes */}
          {archivedNotes.length > 0 && (
            <div className="mt-1 border-t border-[var(--border-subtle)]">
              <button onClick={() => setShowArchivedNotes((v) => !v)}
                className="flex items-center gap-1.5 w-full px-3 py-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors">
                {showArchivedNotes ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
                {archivedNotes.length} archived
              </button>
              {showArchivedNotes && archivedNotes.map((note) => (
                <ArchivedNoteListItem key={note.id} note={note}
                  onRestore={() => restoreNote(note.id)}
                  onDelete={() => setDeleteNoteId(note.id)} />
              ))}
            </div>
          )}
        </div>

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
            onDragOver={(e) => { e.preventDefault(); setDropTarget("__root__"); }}
            onDragLeave={() => setDropTarget(null)}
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

      <ModalShell
        open={!!deleteNoteId}
        onClose={() => setDeleteNoteId(null)}
        size="sm"
        title={deleteTarget?.type === "template" ? "Delete template?" : "Delete note?"}
        footer={<>
          <DialogClose asChild>
            <Button variant="ghost" size="sm">Cancel</Button>
          </DialogClose>
          <Button
            variant="danger" size="sm"
            onClick={() => deleteNoteId && handleDelete(deleteNoteId)}
          >
            <Trash2 size={13} /> Delete
          </Button>
        </>}
      >
          <div className="px-5 py-4 space-y-4">
            <p className="text-sm text-[var(--text-secondary)]">
              <strong className="text-[var(--text-primary)]">
                {deleteTarget?.title ?? "This note"}
              </strong>{" "}
              will be permanently deleted. This cannot be undone.
            </p>
          </div>
      </ModalShell>
     </div>
   );
 }

