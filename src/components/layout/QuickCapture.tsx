"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import { ModalShell } from "@/components/ui/modal-shell";
import { appClient } from "@/lib/ipc/app";
import { aiClient } from "@/lib/ipc/ai";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { MicroLabel } from "@/components/ui/labels";
import { Spinner } from "@/components/ui/spinner";
import {
  applyCaptureEdits,
  captureColumn,
  commitCapture,
  describeCommit,
  undoCapture,
  type CaptureCommitResult,
  type CaptureEdits,
} from "@/lib/capture/commit";
import type { CaptureProposal } from "../../../shared/capture/types";
import type { ID } from "@/types";

type CaptureKind = "auto" | "task" | "note";
const KIND_KEY = "cairn.quickCapture.kind";
const KIND_LABELS: Record<CaptureKind, string> = { auto: "Auto", task: "Card", note: "Note" };

function readKind(): CaptureKind {
  try {
    const v = localStorage.getItem(KIND_KEY);
    return v === "task" || v === "note" || v === "auto" ? v : "auto";
  } catch {
    return "auto";
  }
}

/** The proposal as the user is editing it on the review step. */
interface Draft extends CaptureEdits {
  proposal: CaptureProposal;
  keepTask: boolean[];
  tagNames: string[];
  linkNoteIds: string[];
}

interface Saved {
  message: string;
  result?: CaptureCommitResult;
}

const FIELD =
  "w-full px-3 py-2 text-sm rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none focus:border-[var(--accent)]";
const PICKER =
  "px-2 py-1 text-xs rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent)]";

/**
 * Quick Capture — opened by the global shortcut (⌘⇧Space / Ctrl⇧Space) or the
 * tray menu. "Auto" files captured text by itself: it proposes the project,
 * a note and/or cards, tags and links to related notes, and the user confirms
 * or adjusts before anything is written. "Card" and "Note" add one item to a
 * project picked by hand, without navigating away from what's open.
 */
export function QuickCapture() {
  const { activeWorkspaceId, activeProjectId, projects, notes, getProjectColumns, createCard, updateCard, createNote } =
    useCairnStore(useShallow((s) => ({
      activeWorkspaceId: s.activeWorkspaceId,
      activeProjectId: s.activeProjectId,
      projects: s.projects,
      notes: s.notes,
      getProjectColumns: s.getProjectColumns,
      createCard: s.createCard,
      updateCard: s.updateCard,
      createNote: s.createNote,
    })));

  const [open, setOpen] = useState(false);
  const [kind, setKindState] = useState<CaptureKind>("auto");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [projectId, setProjectId] = useState<ID | null>(null);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [filing, setFiling] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  /** Bumped by Back / close so a late proposal for old text is ignored. */
  const requestRef = useRef(0);

  const workspaceProjects = useMemo(
    () => projects.filter((p) => p.workspaceId === activeWorkspaceId && !p.archivedAt),
    [projects, activeWorkspaceId],
  );
  const noteTitles = useMemo(() => new Map(notes.map((n) => [n.id, n.title])), [notes]);

  const focusField = (k: CaptureKind) => setTimeout(() => (k === "auto" ? textRef.current : titleRef.current)?.focus(), 50);

  useEffect(() => {
    return appClient.onQuickCapture(() => {
      const k = readKind();
      setKindState(k);
      setOpen(true);
      setSaved(null);
      // Always target the project you're looking at now, not the last capture's.
      setProjectId(activeProjectId);
      // Focus after the dialog mounts / the window regains focus.
      focusField(k);
    });
  }, [activeProjectId]);

  const setKind = (k: CaptureKind) => {
    setKindState(k);
    setError(null);
    try { localStorage.setItem(KIND_KEY, k); } catch { /* storage unavailable */ }
    focusField(k);
  };

  const targetProject = projectId ?? activeProjectId ?? workspaceProjects[0]?.id ?? null;
  const column = targetProject ? captureColumn(getProjectColumns(targetProject)) : undefined;
  const canSave = title.trim() !== "" && !!targetProject && (kind === "note" || !!column);

  const close = () => {
    requestRef.current += 1;
    setOpen(false);
    setProjectId(null);
    setTitle("");
    setBody("");
    setFiling(false);
    setDraft(null);
    setError(null);
  };

  const save = (keepOpen: boolean) => {
    if (!canSave || !targetProject) return;
    const name = title.trim();
    if (kind === "task") {
      const card = createCard(column!.id, targetProject, name);
      if (body.trim()) updateCard(card.id, { description: body.trim() });
      setSaved({ message: `Added “${name}” to ${column!.name}` });
    } else {
      createNote(targetProject, name, "note", "", body.trim());
      setSaved({ message: `Created note “${name}”` });
    }
    setTitle("");
    setBody("");
    if (keepOpen) titleRef.current?.focus();
    else setOpen(false);
  };

  // ── Auto: propose, review, save ─────────────────────────────

  const fileIt = async () => {
    const text = body.trim();
    if (!text || filing || !activeWorkspaceId) return;
    const request = ++requestRef.current;
    setFiling(true);
    setError(null);
    setSaved(null);
    try {
      const proposal = await aiClient.proposeCapture({ workspaceId: activeWorkspaceId, text, activeProjectId });
      if (request !== requestRef.current) return;
      if (!proposal) {
        setError("Add a project first, then capture into it.");
        return;
      }
      setDraft({
        proposal,
        projectId: proposal.projectId,
        noteTitle: proposal.note?.title ?? "",
        keepTask: proposal.tasks.map(() => true),
        tagNames: proposal.tagNames,
        linkNoteIds: proposal.linkNoteIds,
      });
    } catch (e) {
      if (request === requestRef.current) setError(e instanceof Error ? e.message : "Couldn't file that capture.");
    } finally {
      if (request === requestRef.current) setFiling(false);
    }
  };

  const backToEdit = () => {
    requestRef.current += 1;
    setFiling(false);
    setDraft(null);
    focusField("auto");
  };

  const saveDraft = () => {
    if (!draft) return;
    const reviewed = applyCaptureEdits(draft.proposal, draft, noteTitles);
    if (!reviewed.note && reviewed.tasks.length === 0) {
      setError("Keep at least one card.");
      return;
    }
    try {
      const result = commitCapture(useCairnStore.getState(), reviewed);
      setSaved({ message: `Filed ${describeCommit(result)} in ${result.projectName}`, result });
      setDraft(null);
      setBody("");
      setError(null);
      focusField("auto");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save that capture.");
    }
  };

  const undo = () => {
    if (!saved?.result) return;
    undoCapture(useCairnStore.getState(), saved.result);
    setSaved({ message: "Undone" });
  };

  if (!open) return null;

  const footerHint =
    kind === "auto"
      ? draft ? "↵ save · Esc close" : "⌘↵ file it"
      : kind === "task" && column ? `→ ${column.name}` : "↵ save · ⇧↵ save & add another";

  const footer = (
    <div className="flex items-center justify-between w-full gap-2">
      <span className={cn("flex items-center gap-2 min-w-0 text-xs", error ? "text-[var(--warning)]" : "text-[var(--text-tertiary)]")}>
        <span className="truncate">{error ?? saved?.message ?? footerHint}</span>
        {!error && saved?.result && (
          <Button variant="ghost" size="xs" onClick={undo}>Undo</Button>
        )}
      </span>
      <div className="flex gap-2 shrink-0">
        {kind === "auto" && draft ? (
          <>
            <Button variant="default" size="sm" onClick={backToEdit}>Back</Button>
            <Button variant="accent" size="sm" autoFocus onClick={saveDraft}>Save</Button>
          </>
        ) : kind === "auto" ? (
          <>
            <Button variant="default" size="sm" onClick={close}>Close</Button>
            <Button variant="accent" size="sm" disabled={!body.trim() || filing} onClick={() => void fileIt()}>
              {filing ? <><Spinner size={11} /> Filing…</> : "File it"}
            </Button>
          </>
        ) : (
          <>
            <Button variant="default" size="sm" onClick={close}>Close</Button>
            <Button variant="accent" size="sm" disabled={!canSave} onClick={() => save(false)}>
              {kind === "task" ? "Add card" : "Create note"}
            </Button>
          </>
        )}
      </div>
    </div>
  );

  return (
    <ModalShell
      open={open}
      onClose={close}
      size="sm"
      title="Quick capture"
      description={kind === "auto" ? "Type anything and Cairn files it for you" : "Add a card or note to a project"}
      footer={footer}
    >
      <div className="flex flex-col gap-3 px-5 pt-1 pb-2">
        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label="Capture type" className="flex rounded-md border border-[var(--border)] overflow-hidden">
            {(["auto", "task", "note"] as const).map((k) => (
              <button
                key={k}
                role="radio"
                aria-checked={kind === k}
                disabled={filing || !!draft}
                onClick={() => setKind(k)}
                className={cn(
                  "px-3 py-1 text-xs transition-colors",
                  kind === k ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)]",
                )}
              >
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>
          {kind !== "auto" && (
            <select
              aria-label="Project"
              value={targetProject ?? ""}
              onChange={(e) => setProjectId(e.target.value || null)}
              className={cn(PICKER, "flex-1 min-w-0")}
            >
              {workspaceProjects.map((p) => (
                <option key={p.id} value={p.id}>{p.icon ? `${p.icon} ` : ""}{p.name}</option>
              ))}
            </select>
          )}
        </div>

        {kind === "auto" && draft ? (
          <CaptureReview draft={draft} setDraft={setDraft} projects={workspaceProjects} noteTitles={noteTitles} onSave={saveDraft} />
        ) : kind === "auto" ? (
          <textarea
            ref={textRef}
            autoFocus
            value={body}
            disabled={filing}
            onChange={(e) => { setBody(e.target.value); setSaved(null); setError(null); }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) { e.preventDefault(); void fileIt(); }
            }}
            rows={5}
            aria-label="Capture"
            placeholder="A thought, a to-do, meeting notes… Cairn picks the project, tags and links."
            className={cn(FIELD, "resize-none")}
          />
        ) : (
          <>
            <input
              ref={titleRef}
              autoFocus
              value={title}
              onChange={(e) => { setTitle(e.target.value); setSaved(null); }}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); save(e.shiftKey); } }}
              placeholder={kind === "task" ? "What needs doing?" : "Note title"}
              className={FIELD}
            />
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(false); } }}
              rows={3}
              placeholder={kind === "task" ? "Details (optional)" : "Body (optional, markdown)"}
              className={cn(FIELD, "text-xs resize-none")}
            />
            {kind === "task" && targetProject && !column && (
              <p className="text-xs text-[var(--warning)]">This project has no board columns yet.</p>
            )}
          </>
        )}
      </div>
    </ModalShell>
  );
}

/** The review step: what Auto proposes, every part of it adjustable before saving. */
function CaptureReview({
  draft,
  setDraft,
  projects,
  noteTitles,
  onSave,
}: {
  draft: Draft;
  setDraft: (d: Draft) => void;
  projects: readonly { id: ID; name: string; icon?: string }[];
  noteTitles: ReadonlyMap<ID, string>;
  onSave: () => void;
}) {
  const { proposal } = draft;
  const keptTasks = draft.keepTask.filter(Boolean).length;
  const links = draft.linkNoteIds.filter((id) => noteTitles.has(id));
  const noteBody = applyCaptureEdits(proposal, draft, noteTitles).note?.body ?? "";
  return (
    <div
      className="flex flex-col gap-3"
      data-testid="capture-review"
      onKeyDown={(e) => {
        // "↵ save" from anywhere on the review step except the project menu and buttons, which use Enter themselves.
        const tag = (e.target as HTMLElement).tagName;
        if (e.key === "Enter" && !e.nativeEvent.isComposing && tag !== "SELECT" && tag !== "BUTTON") {
          e.preventDefault();
          onSave();
        }
      }}
    >
      <p className="text-xs text-[var(--text-secondary)]">
        {proposal.source === "ai" ? proposal.reason : `Filed without AI. ${proposal.reason}`}
      </p>

      <label className="flex flex-col gap-1">
        <MicroLabel>Project</MicroLabel>
        <select
          aria-label="Project"
          value={draft.projectId}
          onChange={(e) => setDraft({ ...draft, projectId: e.target.value })}
          className={PICKER}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>{p.icon ? `${p.icon} ` : ""}{p.name}</option>
          ))}
        </select>
      </label>

      {proposal.note && (
        <div className="flex flex-col gap-1">
          <MicroLabel>Note</MicroLabel>
          <input
            aria-label="Note title"
            value={draft.noteTitle}
            onChange={(e) => setDraft({ ...draft, noteTitle: e.target.value })}
            className={FIELD}
          />
          <span className="text-xs text-[var(--text-tertiary)] line-clamp-2 whitespace-pre-line">{noteBody}</span>
        </div>
      )}

      {proposal.tasks.length > 0 && (
        <div className="flex flex-col gap-1">
          <MicroLabel>{keptTasks === 1 ? "1 card" : `${keptTasks} cards`}</MicroLabel>
          {proposal.tasks.map((t, i) => (
            <label key={i} className="flex items-center gap-2 text-sm text-[var(--text-primary)]">
              <input
                type="checkbox"
                checked={draft.keepTask[i]}
                onChange={(e) => setDraft({ ...draft, keepTask: draft.keepTask.map((v, j) => (j === i ? e.target.checked : v)) })}
              />
              <span className={cn("truncate", !draft.keepTask[i] && "line-through text-[var(--text-tertiary)]")}>{t.title}</span>
              {t.dueDate && <span className="text-2xs text-[var(--text-tertiary)] shrink-0">due {t.dueDate}</span>}
              {t.priority && t.priority !== "medium" && <span className="text-2xs text-[var(--text-tertiary)] shrink-0">{t.priority}</span>}
            </label>
          ))}
        </div>
      )}

      {draft.tagNames.length > 0 && (
        <Chips
          label="Tags"
          items={draft.tagNames.map((name) => ({ key: name, text: `#${name}` }))}
          onRemove={(key) => setDraft({ ...draft, tagNames: draft.tagNames.filter((n) => n !== key) })}
        />
      )}

      {links.length > 0 && (
        <Chips
          label="Links to"
          items={links.map((id) => ({ key: id, text: noteTitles.get(id)! }))}
          onRemove={(key) => setDraft({ ...draft, linkNoteIds: draft.linkNoteIds.filter((id) => id !== key) })}
        />
      )}
    </div>
  );
}

function Chips({ label, items, onRemove }: { label: string; items: { key: string; text: string }[]; onRemove: (key: string) => void }) {
  return (
    <div className="flex flex-col gap-1">
      <MicroLabel>{label}</MicroLabel>
      <div className="flex flex-wrap gap-1">
        {items.map((it) => (
          <span key={it.key} className="flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text-secondary)]">
            <span className="truncate max-w-48">{it.text}</span>
            <IconButton label={`Remove ${it.text}`} size="sm" className="size-auto p-0.5" onClick={() => onRemove(it.key)}>
              <X size={10} />
            </IconButton>
          </span>
        ))}
      </div>
    </div>
  );
}
