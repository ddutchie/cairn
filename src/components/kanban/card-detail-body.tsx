"use client";

import React, { useState, useMemo, useRef } from "react";
import { Tag as TagIcon, FileText, Link, ExternalLink, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { sortTagsByUsage } from "@/lib/tag-utils";
import { parseWikilinks, resolveWikilinkRef } from "@/lib/wikilink-parser";
import { revealNote } from "@/lib/events";
import { noteFilesClient } from "@/lib/ipc/notes";
import { errorMessage } from "@/lib/ipc/client";
import { SpawnAgentModal } from "@/components/agent/SpawnAgentModal";
import { NoteMarkdownPreview } from "@/components/notes/NoteMarkdownPreview";
import { CardDetailSidebar } from "./card-detail-sidebar";
import { computeDoneColumnIds, computeCandidateBlockers } from "./card-detail-utils";
import { IconButton } from "@/components/ui/icon-button";

interface CardDetailBodyProps {
  cardId: string;
  /** Called after archive/duplicate/delete/move-to-project and note-open actions that dismiss the surface. */
  onClose?: () => void;
  /** When true, renders the project/column breadcrumb at the top of the main column (panel mode). The modal renders it in its header instead. */
  showBreadcrumb?: boolean;
  /** Tailwind min-height for the description box. Modal uses a taller box than the docked panel. */
  descMinHeight?: string;
  /** Rows for the description textarea. */
  descRows?: number;
}

/**
 * Shared body for the card-detail surfaces (`CardDetailModal` dialog and the
 * inline `CardDetailPanel`). Owns all the store wiring, derived data, the
 * title/description/tags/linked-notes editors, and the metadata sidebar.
 * The two wrappers differ only in chrome (Dialog vs docked div) and a couple
 * of sizing knobs.
 */
export function CardDetailBody({
  cardId,
  onClose,
  showBreadcrumb = false,
  descMinHeight = "min-h-[12rem]",
  descRows = 8,
}: CardDetailBodyProps) {
  const {
    cards, columns, projects, notes,
    updateCard, deleteCard, archiveCard, duplicateCard,
    unlinkNoteFromCard, moveCardToProject,
    addCardBlocker, removeCardBlocker,
    tags, getProjectNotes, linkNoteToCard,
    setView, activeWorkspaceId, getWorkspaceProjects,
  } = useCairnStore(useShallow((s) => ({
    cards: s.cards, columns: s.columns, projects: s.projects, notes: s.notes,
    updateCard: s.updateCard, deleteCard: s.deleteCard, archiveCard: s.archiveCard,
    duplicateCard: s.duplicateCard, unlinkNoteFromCard: s.unlinkNoteFromCard,
    moveCardToProject: s.moveCardToProject, addCardBlocker: s.addCardBlocker,
    removeCardBlocker: s.removeCardBlocker, tags: s.tags,
    getProjectNotes: s.getProjectNotes, linkNoteToCard: s.linkNoteToCard,
    setView: s.setView, activeWorkspaceId: s.activeWorkspaceId,
    getWorkspaceProjects: s.getWorkspaceProjects,
  })));

  const [spawnAgentOpen, setSpawnAgentOpen] = useState(false);
  const [isEditingDesc, setIsEditingDesc] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);

  const card = useMemo(() => cards.find((c) => c.id === cardId), [cards, cardId]);
  const column         = useMemo(() => card ? columns.find((c) => c.id === card.columnId) : undefined, [card, columns]);
  const project        = useMemo(() => card ? projects.find((p) => p.id === card.projectId) : undefined, [card, projects]);
  const projectColumns = useMemo(() => card ? columns.filter((c) => c.projectId === card.projectId).sort((a, b) => a.order - b.order) : [], [card, columns]);
  const linkedNotes    = useMemo(() => card ? card.linkedNoteIds.map((nId) => notes.find((n) => n.id === nId)).filter(Boolean) : [], [card, notes]);
  const projectNotes   = useMemo(() => card ? getProjectNotes(card.projectId) : [], [card, getProjectNotes]);
  const projectTags    = useMemo(() => card ? tags.filter((t) => t.workspaceId === card.workspaceId) : [], [card, tags]);
  const projectCards   = useMemo(() => card ? cards.filter((c) => c.projectId === card.projectId) : [], [card, cards]);
  // Most-used tags float to the top of the toggle grid.
  const sortedProjectTags = useMemo(
    () => sortTagsByUsage(projectTags, projectNotes, projectCards),
    [projectTags, projectNotes, projectCards],
  );
  const otherProjects  = useMemo(() => card ? (activeWorkspaceId ? getWorkspaceProjects(activeWorkspaceId) : projects).filter((p) => p.id !== card.projectId && !p.archivedAt) : [], [card, activeWorkspaceId, getWorkspaceProjects, projects]);
  // Notes referenced via [[wikilink]] in the description that aren't explicitly
  // linked yet. Derived (regex scan, preferring same-project title matches) —
  // never auto-written to `linkedNoteIds`, which would dirty the card on every
  // keystroke. Rendered below as a one-click "link" suggestion list.
  const mentionedNotes = useMemo(() => {
    if (!card?.description?.includes("[[")) return [];
    const seen = new Set<string>();
    const out: typeof notes = [];
    for (const wl of parseWikilinks(card.description)) {
      const { hit: target } = resolveWikilinkRef(wl.title, (title) => {
        const lower = title.toLowerCase();
        return (
          projectNotes.find((n) => !n.archivedAt && n.title.toLowerCase() === lower) ??
          // Same workspace only — linkNoteToCard doesn't validate workspace IDs,
          // so a same-title note from another workspace must never surface here.
          notes.find((n) => n.workspaceId === card.workspaceId && !n.archivedAt && n.title.toLowerCase() === lower)
        );
      });
      if (!target || seen.has(target.id)) continue;
      if (card.linkedNoteIds.includes(target.id)) continue;
      seen.add(target.id);
      out.push(target);
    }
    return out;
  }, [card, projectNotes, notes]);

  if (!card) return null;

  /** Save pasted or dropped images as workspace attachments and embed them in the description. */
  async function addImages(files: File[]) {
    setImageError(null);
    // Uploads go to whichever workspace is open when they arrive, so stop if it changes while a file is read.
    const workspaceAtStart = useCairnStore.getState().activeWorkspaceId;
    for (const file of files) {
      try {
        const data = await file.arrayBuffer();
        if (useCairnStore.getState().activeWorkspaceId !== workspaceAtStart) {
          setImageError("The workspace changed, so the remaining images were not added.");
          return;
        }
        const { assetUrl: embed } = await noteFilesClient.uploadAsset(file.name, data);
        // Read after the upload: the editor may have opened or closed in the meantime.
        const textarea = descRef.current;
        if (textarea) {
          // After the selection, never over it: the text may have been selected during the upload.
          textarea.setRangeText(embed, textarea.selectionEnd, textarea.selectionEnd, "end");
        } else {
          const saved = useCairnStore.getState().cards.find((c) => c.id === cardId)?.description?.trimEnd();
          updateCard(cardId, { description: saved ? `${saved}\n\n${embed}` : embed });
        }
      } catch (err) {
        setImageError(`Couldn't add ${file.name}: ${errorMessage(err)}`);
      }
    }
  }

  function handleImageTransfer(e: React.SyntheticEvent, data: DataTransfer) {
    const images = Array.from(data.files).filter((f) => f.type.startsWith("image/"));
    if (images.length === 0) return;
    e.preventDefault();
    void addImages(images);
  }

  const doneColumnIds = computeDoneColumnIds(columns, card.projectId);
  const blockerCards = (card.blockedByIds ?? []).map((id) => cards.find((c) => c.id === id)).filter(Boolean) as typeof cards;
  const candidateBlockers = computeCandidateBlockers(cards, card, doneColumnIds);

  return (
    <>
      {/* Main content */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
        {showBreadcrumb && (
          <div className="flex items-center gap-2 mb-1">
            <span className="text-xs text-[var(--text-tertiary)]">
              {project?.name} / {column?.name}
            </span>
          </div>
        )}

        {/* Title */}
        <div>
          <input
            type="text"
            defaultValue={card.title}
            onBlur={(e) => updateCard(cardId, { title: e.target.value })}
            className="w-full bg-transparent text-lg font-semibold text-[var(--text-primary)] focus:outline-none border-b border-[var(--border-subtle)] hover:border-[var(--border)] focus:border-[var(--accent)] pb-1 transition-colors"
          />
        </div>

        {/* Description */}
        <div
          onPaste={(e) => {
            // Office apps put a picture of the copied text next to the text: keep the text.
            if (!e.clipboardData.types.includes("text/plain")) handleImageTransfer(e, e.clipboardData);
          }}
          onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
          onDrop={(e) => handleImageTransfer(e, e.dataTransfer)}
        >
          <label className="block text-xs font-medium text-[var(--text-tertiary)] mb-2">Description</label>
          {isEditingDesc ? (
            <textarea
              ref={descRef}
              autoFocus
              defaultValue={card.description ?? ""}
              onBlur={(e) => {
                updateCard(cardId, { description: e.target.value });
                setIsEditingDesc(false);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              placeholder="Add a description… Paste or drop images here."
              rows={descRows}
              className={cn("w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-3 py-2.5 text-sm text-[var(--text-secondary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)] resize-none leading-relaxed", descMinHeight)}
            />
          ) : (
            <div
              role="button"
              tabIndex={0}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("a, button")) return;
                setIsEditingDesc(true);
              }}
              onKeyDown={(e) => {
                if ((e.target as HTMLElement).closest("a, button")) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setIsEditingDesc(true);
                }
              }}
              className={cn("w-full bg-[var(--surface-2)] border border-[var(--border)] hover:border-[color-mix(in_srgb,var(--accent)_40%,transparent)] rounded-lg px-3 py-2.5 text-sm text-[var(--text-secondary)] cursor-pointer transition-colors overflow-y-auto focus:outline-none focus-visible:border-[var(--accent)]", descMinHeight)}
            >
              {card.description?.trim() ? (
                <NoteMarkdownPreview content={card.description} className="!px-3 !py-2.5" />
              ) : (
                <span className="text-[var(--text-tertiary)] italic">Add a description…</span>
              )}
            </div>
          )}
          {imageError && <p role="alert" className="mt-1.5 text-xs text-[var(--danger)]">{imageError}</p>}
        </div>

        {/* Tags */}
        <div>
          <label className="block text-xs font-medium text-[var(--text-tertiary)] mb-2">
            <TagIcon size={10} className="inline mr-1" />Tags
          </label>
          <div className="flex flex-wrap gap-1.5">
            {sortedProjectTags.map((tag) => (
              <button
                key={tag.id}
                onClick={() => {
                  const has = card.tagIds.includes(tag.id);
                  updateCard(cardId, {
                    tagIds: has
                      ? card.tagIds.filter((id) => id !== tag.id)
                      : [...card.tagIds, tag.id],
                  });
                }}
                className={cn(
                  "transition-all rounded focus-visible:outline-none",
                  !card.tagIds.includes(tag.id) && "opacity-50 hover:opacity-80"
                )}
              >
                <Badge
                  color={tag.color}
                  className={card.tagIds.includes(tag.id) ? "opacity-100" : undefined}
                  style={card.tagIds.includes(tag.id) ? {
                    borderColor: tag.color ? `color-mix(in srgb, ${tag.color} 60%, transparent)` : "var(--accent)",
                  } : undefined}
                >{tag.name}</Badge>
              </button>
            ))}
          </div>
        </div>

        {/* Linked notes */}
        <div>
          <label className="block text-xs font-medium text-[var(--text-tertiary)] mb-2">
            <FileText size={10} className="inline mr-1" />Linked notes
          </label>
          <div className="space-y-2">
            {linkedNotes.map((note) => note && (
              <div key={note.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] group">
                <FileText size={12} className="text-[var(--text-tertiary)] flex-shrink-0" />
                <span className="text-xs text-[var(--text-secondary)] flex-1 truncate" title={note.title}>{note.title}</span>
                <IconButton label="Open note" tooltipSide="top" onClick={() => { revealNote(setView, note.id); onClose?.(); }} className="size-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-[var(--text-tertiary)] hover:text-[var(--accent)] transition-all">
                  <ExternalLink size={11} aria-hidden="true" />
                </IconButton>
                <IconButton label="Unlink note" tooltipSide="top" onClick={() => unlinkNoteFromCard(note.id, cardId)} className="size-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-[var(--text-tertiary)] hover:text-[var(--danger)] transition-all">
                  <X size={11} aria-hidden="true" />
                </IconButton>
              </div>
            ))}
            {mentionedNotes.length > 0 && (
              <div className="pt-1">
                <p className="text-xs text-[var(--text-tertiary)] mb-1.5">Mentioned in description</p>
                <div className="space-y-1.5">
                  {mentionedNotes.map((note) => (
                    <div key={note.id} className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[var(--surface-2)] border border-dashed border-[var(--border)] group">
                      <FileText size={12} className="text-[var(--text-tertiary)] flex-shrink-0" />
                      <span className="text-xs text-[var(--text-secondary)] flex-1 truncate" title={note.title}>{note.title}</span>
                      <IconButton label={`Link note ${note.title}`} tooltip="Link note to this card" tooltipSide="top" onClick={() => linkNoteToCard(note.id, cardId)} className="size-auto text-[var(--text-tertiary)] hover:text-[var(--accent)] transition-all">
                        <Link size={11} aria-hidden="true" />
                      </IconButton>
                      <IconButton label="Open note" tooltipSide="top" onClick={() => { revealNote(setView, note.id); onClose?.(); }} className="size-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-[var(--text-tertiary)] hover:text-[var(--accent)] transition-all">
                        <ExternalLink size={11} aria-hidden="true" />
                      </IconButton>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {projectNotes.filter((n) => !card.linkedNoteIds.includes(n.id)).length > 0 && (
              <details className="group">
                <summary className="text-xs text-[var(--text-tertiary)] cursor-pointer hover:text-[var(--accent)] transition-colors list-none flex items-center gap-1">
                  <Link size={10} /> Link a note…
                </summary>
                <div className="mt-2 space-y-1 pl-3 border-l border-[var(--border)]">
                  {projectNotes.filter((n) => !card.linkedNoteIds.includes(n.id)).map((note) => (
                    <button key={note.id} onClick={() => linkNoteToCard(note.id, cardId)}
                      className="flex items-center gap-2 w-full px-2 py-1.5 rounded text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors text-left">
                      <FileText size={10} /> {note.title}
                    </button>
                  ))}
                </div>
              </details>
            )}
            {linkedNotes.length === 0 && projectNotes.length === 0 && (
              <p className="text-xs text-[var(--text-tertiary)]">No notes in this project yet</p>
            )}
          </div>
        </div>
      </div>

      {/* Sidebar metadata */}
      <CardDetailSidebar
        card={card}
        columns={columns}
        projectColumns={projectColumns}
        otherProjects={otherProjects}
        blockerCards={blockerCards}
        candidateBlockers={candidateBlockers}
        doneColumnIds={doneColumnIds}
        onUpdateCard={updateCard}
        onAddBlocker={addCardBlocker}
        onRemoveBlocker={removeCardBlocker}
        onMoveToProject={(cId, projectId) => { moveCardToProject(cId, projectId); onClose?.(); }}
        onArchive={() => { archiveCard(cardId); onClose?.(); }}
        onDuplicate={() => { duplicateCard(cardId); onClose?.(); }}
        onDelete={() => { deleteCard(cardId); onClose?.(); }}
        onSpawnAgent={() => setSpawnAgentOpen(true)}
      />

      {/* Spawn Agent Modal */}
      {spawnAgentOpen && (
        <SpawnAgentModal card={card} open={spawnAgentOpen} onClose={() => setSpawnAgentOpen(false)} onSpawned={() => onClose?.()} />
      )}
    </>
  );
}
