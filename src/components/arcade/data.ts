/**
 * What the arcade games read from the workspace: projects with their open
 * tasks and notes, note-to-note links, and tag names. Built once when a game
 * starts (the games never write anything back). A thin workspace falls back to
 * a demo workspace from @cairn/shared/arcade/pixel/arcade-data.
 */

import type { BoardColumn, TaskCard } from "@cairn/shared/types/board";
import type { Note } from "@cairn/shared/types/notes";
import type { Project, Tag } from "@cairn/shared/types/workspace";
import {
  ACCENTS,
  DEMO_DATA,
  buildArcadeProjects,
  cleanArcadeTitle,
  interleave,
  isEnoughArcadeProjects,
  type ArcadeData,
  type ArcadeNote,
  type ArcadeProject,
  type ArcadeTask,
  type DueScope,
} from "@cairn/shared/arcade/pixel/arcade-data";
import type { EntityKind, Label } from "@cairn/shared/arcade/pixel/kinds";
import type { BiomeName } from "@cairn/shared/arcade/pixel/terrain";

export {
  ACCENTS,
  DEMO_DATA,
  interleave,
  type ArcadeData,
  type ArcadeNote,
  type ArcadeProject,
  type ArcadeTask,
  type DueScope,
  type EntityKind,
  type Label,
  type BiomeName,
};

export interface ArcadeSource {
  projects: Project[];
  notes: Note[];
  cards: TaskCard[];
  columns: BoardColumn[];
  tags: Tag[];
  workspaceId: string | null;
  now?: Date;
}

export function buildArcadeData(src: ArcadeSource): ArcadeData {
  const now = src.now ?? new Date();
  const inWs = <T extends { workspaceId: string }>(x: T) => !src.workspaceId || x.workspaceId === src.workspaceId;
  const colType = new Map(src.columns.map((c) => [c.id, c.type]));
  const open = src.cards.filter((c) => inWs(c) && !c.archivedAt && colType.get(c.columnId) !== "done");
  const notes = src.notes.filter((n) => inWs(n) && !n.archivedAt && !n.deletedAt && n.title.trim());
  const entries = src.projects
    .filter((p) => inWs(p) && !p.archivedAt)
    .map((p) => ({
      id: p.id,
      name: p.name,
      tasks: open
        .filter((c) => c.projectId === p.id)
        .map((c) => ({ id: c.id, title: c.title, priority: c.priority, dueDate: c.dueDate, order: c.order })),
      notes: notes
        .filter((n) => n.projectId === p.id)
        .map((n) => ({
          id: n.id,
          title: n.title,
          body: n.content ?? n.contentText,
          linkedIds: n.linkedNoteIds,
          isPinned: n.isPinned,
          updatedAt: n.updatedAt,
          // A loaded body gives a real size (about five characters a word); the <=200-char excerpt only a guess.
          words: Math.max(80, n.content ? Math.round(n.content.trim().length / 5) : (n.contentText?.length ?? 0) * 6),
        })),
    }));

  const out = buildArcadeProjects(entries, now);
  const tags = src.tags.filter(inWs).map((t) => cleanArcadeTitle(t.name)).slice(0, 12);
  // Uncapped: every open task and live note in the projects shown, for Angler's tank cleanup.
  // Built from the workspace sources (not the title-filtered display lists) so a
  // live note with a blank title still protects its saved fish.
  const shown = new Set(out.map((x) => x.id));
  const liveIds = [
    ...open.filter((c) => shown.has(c.projectId)).map((c) => c.id),
    ...src.notes.filter((n) => inWs(n) && !n.archivedAt && !n.deletedAt && shown.has(n.projectId)).map((n) => n.id),
  ];
  const data: ArcadeData = { projects: out, tags, labels: [], demo: false, liveIds };
  data.labels = interleave(data);
  return isEnoughArcadeProjects(out, data.labels.length) ? data : DEMO_DATA;
}
