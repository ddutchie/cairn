/**
 * "While you were away": what changed between the office as you last saw it and now. The host keeps
 * the snapshot on this device (`OfficeSeen`, per workspace); the office never writes workspace data.
 */

import type { OfficeData, OfficeProject } from "./data";
import { diffOffice } from "./events";

/** This long without touching the office counts as away. */
export const AWAY_MS = 30 * 60_000;

/** The office at the last sign of you: only what the recap compares. */
export interface OfficeSeen {
  at: number;
  projects: {
    id: string;
    doneThisWeek: number;
    doneTotal: number;
    /** Open cards: id, column, title. */
    cards: [string, string, string][];
    /** Notes: id, and when last changed. */
    notes: [string, string][];
  }[];
}

export interface RecapRow {
  project: string;
  done: number;
  added: number;
  notes: number;
}

export interface Recap {
  /** How long you were away: "45 MIN", "3H", "2D". */
  away: string;
  rows: RecapRow[];
  /** Finished tasks' titles, as far as they were open when you left. */
  titles: string[];
}

export function seeOffice(d: OfficeData, at: number): OfficeSeen {
  return {
    at,
    projects: d.projects.map((p) => ({
      id: p.id,
      doneThisWeek: p.doneThisWeek,
      doneTotal: p.doneTotal,
      cards: p.cards.map((c) => [c.id, c.columnId, c.title]),
      notes: p.notes.map((n) => [n.id, n.rev ?? ""]),
    })),
  };
}

/** A stored snapshot, or null when there is none or it isn't one. */
export function parseSeen(raw: string | null | undefined): OfficeSeen | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as OfficeSeen;
    const pairs = (x: unknown, n: number) => Array.isArray(x) && x.every((r) => Array.isArray(r) && r.length === n && r.every((v) => typeof v === "string"));
    const ok =
      typeof s?.at === "number" &&
      Array.isArray(s.projects) &&
      s.projects.every((p) => typeof p?.id === "string" && typeof p.doneThisWeek === "number" && typeof p.doneTotal === "number" && pairs(p.cards, 3) && pairs(p.notes, 2));
    return ok ? s : null;
  } catch {
    return null;
  }
}

export function awayLabel(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} MIN`;
  const h = Math.floor(min / 60);
  return h < 48 ? `${h}H` : `${Math.floor(h / 24)}D`;
}

/** What happened since `seen`, busiest project first; null when nothing did. */
export function makeRecap(seen: OfficeSeen, now: OfficeData, at: number): Recap | null {
  const before: OfficeData = {
    workspace: now.workspace,
    demo: false,
    projects: seen.projects.map((p): OfficeProject => ({
      id: p.id, name: "", accent: "", columns: [], doneThisWeek: p.doneThisWeek, doneTotal: p.doneTotal,
      cards: p.cards.map(([id, columnId, title]) => ({ id, columnId, title, priority: "medium", zone: "backlog", assignee: null, overdue: false, dueToday: false, dueKey: null })),
      notes: p.notes.map(([id, rev]) => ({ id, title: "", pinned: false, rev })),
    })),
  };
  const titleOf = new Map(seen.projects.flatMap((p) => p.cards.map(([id, , title]) => [id, title] as const)));
  const rows = new Map<string, RecapRow>();
  const row = (project: string) => {
    let r = rows.get(project);
    if (!r) rows.set(project, (r = { project, done: 0, added: 0, notes: 0 }));
    return r;
  };
  const titles: string[] = [];
  for (const c of diffOffice(before, now)) {
    if (c.k === "task.done") {
      row(c.project).done++;
      const title = titleOf.get(c.id);
      if (title) titles.push(title);
    } else if (c.k === "task.added") row(c.project).added++;
    else if (c.k === "note.added" || c.k === "note.updated") row(c.project).notes++;
  }
  // Tasks both created and finished while you were away were never open in the snapshot.
  if (!now.demo) {
    for (const p of now.projects) {
      const was = seen.projects.find((q) => q.id === p.id);
      const more = was ? p.doneTotal - was.doneTotal : 0;
      if (more > (rows.get(p.id)?.done ?? 0)) row(p.id).done = more;
    }
  }
  if (!rows.size) return null;
  const sorted = [...rows.values()].sort((a, b) => b.done - a.done || b.added + b.notes - (a.added + a.notes));
  return { away: awayLabel(at - seen.at), rows: sorted, titles };
}

/** "3 DONE · 2 NEW · 1 NOTE" */
export function recapLine(r: RecapRow): string {
  return [r.done && `${r.done} DONE`, r.added && `${r.added} NEW`, r.notes && `${r.notes} ${r.notes === 1 ? "NOTE" : "NOTES"}`].filter(Boolean).join(" · ");
}
