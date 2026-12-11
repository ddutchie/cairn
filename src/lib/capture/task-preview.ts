/**
 * Write side of "turn a note into tasks" and chat's `propose_tasks`: create
 * the cards the user kept in the task preview. Goes through Quick Capture's
 * `commitCapture`, so cards land, link and undo exactly like a capture's.
 * Also remembers which chat previews were already created, so a reloaded
 * transcript shows "Created" instead of offering the same cards twice.
 */
import { commitCapture, type CaptureStore } from "./commit";
import type { CaptureTaskDraft, ColumnType } from "../../../shared/capture/types";
import type { ID } from "@/types";

export interface TaskPreviewTarget {
  projectId: ID;
  /** Note the tasks came from: every created card links to it. */
  linkNoteId?: ID;
  /** Column for cards that don't name one (default: Backlog, then To Do, then the first column). */
  columnType?: ColumnType;
}

/** Titles of the live cards in a project, for the preview's duplicate marks. */
export function projectCardTitles(cards: readonly { projectId: ID; title: string; archivedAt?: string }[], projectId: ID): string[] {
  return cards.filter((c) => c.projectId === projectId && !c.archivedAt).map((c) => c.title);
}

/** Create the kept drafts as cards. Throws, leaving nothing behind, when a write fails. */
export function createPreviewTasks(store: CaptureStore, target: TaskPreviewTarget, drafts: readonly CaptureTaskDraft[]): ID[] {
  if (drafts.length === 0) return [];
  if (store.getProjectColumns(target.projectId).length === 0) throw new Error("This project has no board columns yet.");
  const result = commitCapture(store, {
    projectId: target.projectId,
    note: null,
    tasks: drafts.map((d) => (d.columnType || !target.columnType ? d : { ...d, columnType: target.columnType })),
    tagNames: [],
    linkNoteIds: target.linkNoteId ? [target.linkNoteId] : [],
    reason: "",
    source: "ai",
  });
  return result.cardIds;
}

// ── Chat previews already answered ─────────────────────────────────────────

export type PreviewOutcome = { status: "created"; cardIds: ID[] } | { status: "dismissed" };

const KEY = "cairn.taskPreview.v1";
const MAX_REMEMBERED = 200;

type Store = Record<string, PreviewOutcome & { at: number }>;

function read(): Store {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    const value: unknown = raw ? JSON.parse(raw) : {};
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Store) : {};
  } catch {
    return {};
  }
}

/** What the user did with the preview of tool call `callId`, if anything. */
export function previewOutcome(callId: string | undefined): PreviewOutcome | undefined {
  if (!callId) return undefined;
  const hit = read()[callId];
  if (!hit) return undefined;
  return hit.status === "created" ? { status: "created", cardIds: hit.cardIds } : { status: "dismissed" };
}

export function rememberPreviewOutcome(callId: string | undefined, outcome: PreviewOutcome): void {
  if (!callId || typeof localStorage === "undefined") return;
  const all = read();
  all[callId] = { ...outcome, at: Date.now() };
  const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, MAX_REMEMBERED);
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept))); } catch { /* storage full: the card just offers again */ }
}
