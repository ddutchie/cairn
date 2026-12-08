"use client";

// Archive, restore and delete for one project. Shared by the sidebar's project
// menu, the Project settings modal and the foot of the Project Overview, so the
// three places say the same thing and delete always asks the same way.
//
// Archive hides a project and keeps everything (restorable). Delete removes the
// project, its notes and its tasks; the notes folder goes to the system trash
// unless another project (archived included) shares it.

import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Trash2 } from "lucide-react";
import { useCairnStore } from "@/store";
import { writesDuring } from "@/store/ipc";
import { useShallow } from "zustand/react/shallow";
import { plural } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import type { Project } from "@/types";

export function DeleteProjectDialog({ project, open, onClose, onDeleted }: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { notes, cards, deleteProject, hydrateFromElectron } = useCairnStore(useShallow((s) => ({
    notes: s.notes,
    cards: s.cards,
    deleteProject: s.deleteProject,
    hydrateFromElectron: s.hydrateFromElectron,
  })));
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counts = useMemo(() => ({
    notes: notes.filter((n) => n.projectId === project.id && !n.deletedAt).length,
    tasks: cards.filter((c) => c.projectId === project.id).length,
  }), [notes, cards, project.id]);
  // While the delete saves, show the counts from before the store dropped the rows.
  const [savedCounts, setSavedCounts] = useState<typeof counts | null>(null);
  const shown = busy && savedCounts ? savedCounts : counts;
  const matches = typed.trim() === project.name.trim();

  function close() {
    if (busy) return;
    setTyped("");
    setError(null);
    onClose();
  }

  // Waits for the database delete: the store removes the rows at once, so on a
  // failure the dialog stays open and the store reloads from the database.
  async function confirm() {
    if (!matches || busy) return;
    setBusy(true);
    setSavedCounts(counts);
    setError(null);
    try {
      await writesDuring(() => deleteProject(project.id));
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
      await hydrateFromElectron(true);
      return;
    }
    setBusy(false);
    setTyped("");
    onClose();
    onDeleted?.();
  }

  return (
    <ModalShell
      open={open}
      onClose={close}
      size="sm"
      title={
        <span className="flex items-center gap-2">
          <Trash2 size={14} className="text-[var(--danger)]" />
          Delete project
        </span>
      }
      description={`Permanently delete ${project.name}, its notes and its tasks.`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close}>Cancel</Button>
          <Button variant="danger" size="sm" disabled={!matches || busy} onClick={() => void confirm()}>
            <Trash2 size={11} className="mr-1" /> {busy ? "Deleting…" : "Delete project"}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3 text-sm text-[var(--text-secondary)]"
        onSubmit={(e) => { e.preventDefault(); void confirm(); }}
      >
        <p>
          This deletes <span className="font-semibold text-[var(--text-primary)]">{project.name}</span> with{" "}
          {plural(shown.notes, "note")} and {plural(shown.tasks, "task")}. It can&apos;t be undone in Cairn. The
          project&apos;s notes folder goes to the system trash, unless another project uses it.
        </p>
        {!project.archivedAt && (
          <p className="text-xs text-[var(--text-tertiary)]">
            To put it away and keep everything, archive it instead.
          </p>
        )}
        <label className="block">
          <span className="block text-xs text-[var(--text-tertiary)] mb-1">Type the project name to confirm</span>
          <Input
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder={project.name}
            aria-label="Project name"
          />
        </label>
        {error && (
          <p role="alert" className="text-xs text-[var(--danger)]">
            Couldn&apos;t delete the project: {error}
          </p>
        )}
      </form>
    </ModalShell>
  );
}

/** Archive (or restore) and delete buttons, with a line explaining each. */
export function ProjectLifecycleActions({ project, onChange }: {
  project: Project;
  /** Called after an archive, restore or delete (e.g. to close a modal). */
  onChange?: () => void;
}) {
  const { archiveProject, restoreProject } = useCairnStore(useShallow((s) => ({
    archiveProject: s.archiveProject,
    restoreProject: s.restoreProject,
  })));
  // The project being deleted, kept as opened: once the store drops it the
  // Overview moves on to another project while the delete is still saving.
  const [deleting, setDeleting] = useState<Project | null>(null);
  const archived = !!project.archivedAt;

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm text-[var(--text-primary)]">{archived ? "Restore project" : "Archive project"}</div>
          <p className="text-xs text-[var(--text-tertiary)]">
            {archived
              ? "Bring it back to the sidebar, Today, search and the graph."
              : "Hide it from the sidebar, Today, search and the graph. Notes and tasks are kept, and you can restore it."}
          </p>
        </div>
        <Button
          variant="outline"
          size="xs"
          className="shrink-0"
          onClick={() => {
            if (archived) restoreProject(project.id);
            else archiveProject(project.id);
            onChange?.();
          }}
        >
          {archived ? <ArchiveRestore size={11} /> : <Archive size={11} />} {archived ? "Restore" : "Archive"}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm text-[var(--text-primary)]">Delete project</div>
          <p className="text-xs text-[var(--text-tertiary)]">Remove the project, its notes and its tasks for good.</p>
        </div>
        <Button variant="danger" size="xs" className="shrink-0" onClick={() => setDeleting(project)}>
          <Trash2 size={11} /> Delete…
        </Button>
      </div>
      {deleting && (
        <DeleteProjectDialog project={deleting} open onClose={() => setDeleting(null)} onDeleted={onChange} />
      )}
    </div>
  );
}
