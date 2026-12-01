/**
 * Board filter model — what the toolbar chips/menus edit and what saved views
 * persist. Pure, so the matching rules are unit-tested independently of the
 * board component.
 */

import { getDueDateStatus, parseIsoLocal } from "@/lib/utils";
import type { Priority, TaskCard } from "@/types";

/** Person id → name, for the people in the board's workspace. */
export type PersonNames = ReadonlyMap<string, string>;

export type DueFilter = "any" | "overdue" | "week" | "none";

export interface BoardFilter {
  priorities: Priority[];
  text: string;
  /** Exact assignee name, or `personFilterValue(id)`; `UNASSIGNED` matches cards with no assignee. null = any. */
  assignee: string | null;
  /** Card must carry at least one of these tags. Empty = any. */
  tagIds: string[];
  due: DueFilter;
  /** Only cards with at least one blocker that is still open. */
  blockedOnly: boolean;
}

export const UNASSIGNED = "\u0000unassigned";

const PERSON = "\u0000person:";

/** A person is filtered by id, so a rename keeps the filter (and saved views) working. */
export const personFilterValue = (personId: string): string => PERSON + personId;

export const EMPTY_BOARD_FILTER: BoardFilter = {
  priorities: [],
  text: "",
  assignee: null,
  tagIds: [],
  due: "any",
  blockedOnly: false,
};

export interface BoardView {
  id: string;
  name: string;
  filter: BoardFilter;
}

/** True when any criterion narrows the board. */
export function isFilterActive(f: BoardFilter): boolean {
  return (
    f.priorities.length > 0 || f.text.trim() !== "" || f.assignee !== null ||
    f.tagIds.length > 0 || f.due !== "any" || f.blockedOnly
  );
}

/** Number of criteria set (search text excluded) — for the "Filters · 2" badge. */
export function activeCriteriaCount(f: BoardFilter): number {
  return (f.assignee !== null ? 1 : 0) + (f.tagIds.length > 0 ? 1 : 0) + (f.due !== "any" ? 1 : 0) + (f.blockedOnly ? 1 : 0);
}

/**
 * Does `card` pass every active criterion? `openCardIds` is the set of card ids
 * that are still open (not done/archived), used to decide whether a blocker
 * still blocks. `now` is injectable for tests.
 */
export function cardMatchesFilter(
  card: TaskCard,
  f: BoardFilter,
  openCardIds: ReadonlySet<string>,
  now: number = Date.now(),
  people: PersonNames = new Map(),
): boolean {
  if (f.priorities.length > 0 && !f.priorities.includes(card.priority)) return false;
  if (f.assignee !== null) {
    const a = card.assignee?.trim() || null;
    if (f.assignee === UNASSIGNED) {
      if (a !== null) return false;
    } else {
      // A person, or a name (older saved views, or one two people share): cards
      // those people own, plus any card showing the name.
      const id = f.assignee.startsWith(PERSON) ? f.assignee.slice(PERSON.length) : null;
      const name = id === null ? f.assignee : people.get(id);
      const owner = card.ownerPersonId;
      const owned = !!owner && (id === null ? people.get(owner) === name : owner === id);
      if (!owned && (a === null || a !== name)) return false;
    }
  }
  if (f.tagIds.length > 0 && !card.tagIds.some((t) => f.tagIds.includes(t))) return false;
  if (f.due !== "any") {
    if (f.due === "none") {
      if (card.dueDate) return false;
    } else if (!card.dueDate) {
      return false;
    } else if (f.due === "overdue") {
      if (getDueDateStatus(card.dueDate, now) !== "overdue") return false;
    } else {
      // Today through the next 7 days; overdue cards have their own option.
      const dueMs = parseIsoLocal(card.dueDate).getTime();
      const today = new Date(now);
      today.setHours(0, 0, 0, 0);
      if (dueMs < today.getTime() || dueMs - now > 7 * 86_400_000) return false;
    }
  }
  if (f.blockedOnly && !card.blockedByIds.some((id) => openCardIds.has(id))) return false;
  const q = f.text.trim().toLowerCase();
  if (q) return card.title.toLowerCase().includes(q) || (card.description ?? "").toLowerCase().includes(q);
  return true;
}

export interface AssigneeOption {
  value: string;
  label: string;
}

/**
 * The Assignee choices for `cards`, one per label, sorted. A card showing its
 * owner's name, or text naming exactly one person, is listed under that
 * person; any other text is listed as typed. A label two people share is
 * listed once, as text.
 */
export function assigneeOptions(cards: readonly TaskCard[], people: PersonNames = new Map()): AssigneeOption[] {
  const byName = new Map<string, string | null>();
  for (const [id, name] of people) byName.set(name, byName.has(name) ? null : id);
  const out = new Map<string, string>(); // label → value
  const add = (label: string, value: string) => out.set(label, (out.get(label) ?? value) === value ? value : label);
  for (const c of cards) {
    const text = c.assignee?.trim() || null;
    const owner = c.ownerPersonId ? people.get(c.ownerPersonId) : undefined;
    if (c.ownerPersonId && owner !== undefined && (text === null || text === owner)) {
      // A name two people share can't be told apart by id, so it is a text option.
      add(owner, byName.get(owner) === null ? owner : personFilterValue(c.ownerPersonId));
    } else if (text !== null) {
      const id = byName.get(text);
      add(text, id ? personFilterValue(id) : text);
    }
  }
  return [...out].map(([label, value]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
}
