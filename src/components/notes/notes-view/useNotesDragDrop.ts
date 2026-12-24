"use client";

import { useCallback, useEffect, useRef, useState } from "react";

interface NotesDragDropOptions {
  activeProjectId: string | null;
  moveNoteToFolder: (noteId: string, folder: string) => void;
  moveFolder: (projectId: string, from: string, to: string) => void;
}

/**
 * Drag-and-drop state for the notes sidebar: note → folder and folder → folder
 * (reparent subtree). Returns the drop target / dragging flag for the UI plus
 * the handler set FolderTreeNode and NoteListItems expect.
 */
export function useNotesDragDrop({ activeProjectId, moveNoteToFolder, moveFolder }: NotesDragDropOptions) {
  const dragNoteIdRef = useRef<string | null>(null);
  const dragFolderPathRef = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null); // folder path or "__root__"
  const [isDragging, setIsDragging] = useState(false);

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

  // Pinned "Move to root" zone at the bottom of the sidebar.
  const handleRootDragOver = useCallback(() => {
    setDropTarget("__root__");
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

  return {
    dropTarget,
    isDragging,
    handleNoteDragStart,
    handleNoteDragEnd,
    handleFolderDragStart,
    handleFolderDragEndSource,
    handleFolderDragOver,
    handleFolderDragLeave,
    handleFolderDrop,
    handleRootDragOver,
  };
}
