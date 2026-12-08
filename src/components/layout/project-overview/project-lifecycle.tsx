"use client";

// Archive, restore, merge and delete for one project. Shared by the sidebar's project
// menu, the Project settings modal and the foot of the Project Overview, so the
// three places say the same thing and delete always asks the same way.
//
// Archive hides a project and keeps everything (restorable). Delete removes the
// project, its notes and its tasks; the notes folder goes to the system trash
// unless another project (archived included) shares it. Merge moves everything
// into another project of the same workspace, then removes this one.

import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Merge, Trash2 } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { plural } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ModalShell } from "@/components/ui/modal-shell";
import { Combobox } from "@/components/ui/combobox";
import { ProjectIcon } from "@/lib/workspace-icons";
import type { Project } from "@/types";

export function DeleteProjectDialog({ project, open, onClose, onDeleted }: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onDeleted?: () => void;
}) {
  const { notes, cards, deleteProjectAndWait } = useCairnStore(useShallow((s) => ({
    notes: s.notes,
    cards: s.cards,
    deleteProjectAndWait: s.deleteProjectAndWait,
  })));
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const counts = useMemo(() => ({
    notes: notes.filter((n) => n.projectId === project.id && !n.deletedAt).length,
    tasks: cards.filter((c) => c.projectId === project.id).length,
  }), [notes, cards, project.id]);
  const matches = typed.trim() === project.name.trim();

  function close() {
    if (busy) return;
    setTyped("");
    setError(null);
    onClose();
  }

  // The project stays in the store until the database delete succeeds, so
  // whatever opened this dialog (even the last project's Overview) stays
  // mounted, and a failure is shown here with nothing changed.
  async function confirm() {
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    try {
      await deleteProjectAndWait(project.id);
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : String(e));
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
          {plural(counts.notes, "note")} and {plural(counts.tasks, "task")}. It can&apos;t be undone in Cairn. The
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

export function MergeProjectDialog({ project, open, onClose, onMerged }: {
  project: Project;
  open: boolean;
  onClose: () => void;
  onMerged?: () => void;
}) {
  const { projects, notes, cards, mergeProject } = useCairnStore(useShallow((s) => ({
    projects: s.projects,
    notes: s.notes,
    cards: s.cards,
    mergeProject: s.mergeProject,
  })));
  const [targetId, setTargetId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Same workspace only: both folders live in one vault, and people links stay put.
  const options = useMemo(() => projects
    .filter((p) => p.id !== project.id && p.workspaceId === project.workspaceId)
    .map((p) => ({
      value: p.id,
      label: p.name,
      icon: <ProjectIcon name={p.icon} size={13} />,
      group: p.archivedAt ? "Archived" : undefined,
    })), [projects, project.id, project.workspaceId]);
  const target = projects.find((p) => p.id === targetId);
  const counts = useMemo(() => {
    const own = notes.filter((n) => n.projectId === project.id && !n.deletedAt);
    const templates = own.filter((n) => n.type === "template").length;
    return {
      notes: own.length - templates,
      templates,
      tasks: cards.filter((c) => c.projectId === project.id).length,
    };
  }, [notes, cards, project.id]);

  function close() {
    if (busy) return;
    setTargetId(null);
    setError(null);
    onClose();
  }

  async function confirm() {
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    const result = await mergeProject(project.id, target.id);
    setBusy(false);
    if (!result) {
      setError("The merge didn't go through. Nothing was changed.");
      return;
    }
    setTargetId(null);
    onClose();
    onMerged?.();
  }

  return (
    <ModalShell
      open={open}
      onClose={close}
      size="sm"
      title={
        <span className="flex items-center gap-2">
          <Merge size={14} className="text-[var(--text-tertiary)]" />
          Merge project
        </span>
      }
      description={`Move everything in ${project.name} into another project, then remove ${project.name}.`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={close}>Cancel</Button>
          <Button variant="danger" size="sm" disabled={!target || busy} onClick={() => void confirm()}>
            <Merge size={11} className="mr-1" /> {busy ? "Merging…" : "Merge"}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-[var(--text-secondary)]">
        {options.length === 0 ? (
          <p>There&apos;s no other project in this workspace to merge into.</p>
        ) : (
          <>
            <div>
              <span aria-hidden="true" className="block text-xs text-[var(--text-tertiary)] mb-1">Merge into</span>
              <Combobox
                value={targetId}
                options={options}
                onChange={setTargetId}
                placeholder="Choose a project"
                searchPlaceholder="Find a project"
                emptyText="No matching project"
                ariaLabel="Project to merge into"
                className="w-full"
              />
            </div>
            <p>
              {plural(counts.notes, "note")}{counts.templates > 0 ? <>, {plural(counts.templates, "template")}</> : null} and {plural(counts.tasks, "task")} move
              {target ? <> to <span className="font-semibold text-[var(--text-primary)]">{target.name}</span></> : null}, along with
              its idea flows. Tasks land in the column of the same kind, and custom columns are added. Notes files move
              into {target ? `${target.name}'s` : "the other project's"} folder.
            </p>
            <p className="text-xs text-[var(--text-tertiary)]">
              {project.name} is then removed. This can&apos;t be undone in Cairn.
            </p>
          </>
        )}
        {error && (
          <p role="alert" className="text-xs text-[var(--danger)]">{error}</p>
        )}
      </div>
    </ModalShell>
  );
}

/** Archive (or restore), merge and delete buttons, with a line explaining each. */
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
  const [merging, setMerging] = useState<Project | null>(null);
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
          <div className="text-sm text-[var(--text-primary)]">Merge project</div>
          <p className="text-xs text-[var(--text-tertiary)]">Move its notes, tasks and idea flows into another project, then remove it.</p>
        </div>
        <Button variant="outline" size="xs" className="shrink-0" onClick={() => setMerging(project)}>
          <Merge size={11} /> Merge into…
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
      {merging && (
        <MergeProjectDialog project={merging} open onClose={() => setMerging(null)} onMerged={onChange} />
      )}
      {deleting && (
        <DeleteProjectDialog project={deleting} open onClose={() => setDeleting(null)} onDeleted={onChange} />
      )}
    </div>
  );
}
