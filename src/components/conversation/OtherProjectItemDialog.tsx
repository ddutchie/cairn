"use client";

import React, { useEffect, useState } from "react";
import { FolderOpen } from "lucide-react";
import { useCairnStore } from "@/store";
import { useOtherProjectItem } from "@/store/other-project-item";
import { noteClient } from "@/lib/ipc/notes";
import { revealCard, revealNote } from "@/lib/events";
import { ModalShell } from "@/components/ui/modal-shell";
import { Button } from "@/components/ui/button";
import { NoteMarkdownPreview } from "@/components/notes/NoteMarkdownPreview";

/**
 * Shows a note or task that belongs to another project, in place, so the chat the user is in
 * stays open. A banner names the project; "Open in <project>" is the opt-in to leave the chat.
 */
export function OtherProjectItemDialog() {
  const { item, close } = useOtherProjectItem();
  const notes = useCairnStore((s) => s.notes);
  const cards = useCairnStore((s) => s.cards);
  const projects = useCairnStore((s) => s.projects);
  const setActiveProject = useCairnStore((s) => s.setActiveProject);
  const setView = useCairnStore((s) => s.setView);

  const note = item?.type === "note" ? notes.find((n) => n.id === item.id) : undefined;
  const card = item?.type === "task" ? cards.find((c) => c.id === item.id) : undefined;
  const entity = note ?? card;
  const projectName = projects.find((p) => p.id === entity?.projectId)?.name ?? "another project";

  // The store keeps note metadata only: read the body when the dialog opens.
  const [loaded, setLoaded] = useState<{ id: string; content: string } | null>(null);
  const noteId = note?.id;
  const inlineBody = note?.content;
  useEffect(() => {
    if (!noteId || inlineBody) return;
    let cancelled = false;
    noteClient.bodies([noteId]).then((r) => { if (!cancelled) setLoaded({ id: noteId, content: r[0]?.content ?? "" }); }).catch(() => { if (!cancelled) setLoaded({ id: noteId, content: "" }); });
    return () => { cancelled = true; };
  }, [noteId, inlineBody]);
  const body = inlineBody || (loaded && loaded.id === noteId ? loaded.content : null);

  if (!item || !entity) return null;

  const openThere = () => {
    setActiveProject(entity.projectId);
    if (note) revealNote(setView, note.id, item.heading);
    else if (card) revealCard(setView, card.id);
    close();
  };
  const content = note ? body : (card?.description ?? "");

  return (
    <ModalShell
      open
      onClose={close}
      size="lg"
      scrollable
      title={entity.title || (note ? "Untitled note" : "Untitled task")}
      description={`This ${note ? "note" : "task"} is in ${projectName}.`}
      footer={<Button variant="ghost" size="sm" onClick={close}>Close</Button>}
    >
      <div
        role="status"
        className="flex items-center gap-2 -mt-1 mb-3 px-3 py-2 rounded-lg border border-[color-mix(in_srgb,var(--warning)_40%,transparent)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)]"
      >
        <FolderOpen size={14} className="flex-shrink-0 text-[var(--warning)]" />
        <span className="flex-1 min-w-0 text-sm font-medium text-[var(--text-primary)]">
          This {note ? "note" : "task"} is in {projectName}
        </span>
        <Button size="xs" onClick={openThere}>Open in {projectName}</Button>
      </div>
      {content === null ? (
        <p className="text-xs text-[var(--text-tertiary)]">Loading…</p>
      ) : content.trim() ? (
        <NoteMarkdownPreview content={content} inline />
      ) : (
        <p className="text-xs text-[var(--text-tertiary)]">Nothing written yet.</p>
      )}
    </ModalShell>
  );
}
