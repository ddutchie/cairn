import { describe, it, expect } from "vitest";
import { cardMatchesFilter, EMPTY_BOARD_FILTER, UNASSIGNED, isFilterActive, activeCriteriaCount, assigneeOptions, personFilterValue, type BoardFilter } from "./board-filters";
import type { TaskCard } from "@/types";

const NOW = new Date(2026, 9, 4, 12).getTime();
const card = (patch: Partial<TaskCard>): TaskCard => ({
  id: "c", columnId: "todo", projectId: "p", workspaceId: "w", title: "Card", tagIds: [], priority: "medium",
  linkedNoteIds: [], blockedByIds: [], order: 0, createdAt: "", updatedAt: "", version: 0, ...patch,
});
const f = (patch: Partial<BoardFilter>): BoardFilter => ({ ...EMPTY_BOARD_FILTER, ...patch });
const match = (c: TaskCard, flt: BoardFilter, open = new Set<string>()) => cardMatchesFilter(c, flt, open, NOW);

describe("cardMatchesFilter", () => {
  it("passes everything with the empty filter", () => {
    expect(match(card({}), EMPTY_BOARD_FILTER)).toBe(true);
    expect(isFilterActive(EMPTY_BOARD_FILTER)).toBe(false);
  });

  it("filters by assignee, including unassigned", () => {
    expect(match(card({ assignee: "Ana" }), f({ assignee: "Ana" }))).toBe(true);
    expect(match(card({ assignee: "Bo" }), f({ assignee: "Ana" }))).toBe(false);
    expect(match(card({}), f({ assignee: UNASSIGNED }))).toBe(true);
    expect(match(card({ assignee: "  " }), f({ assignee: UNASSIGNED }))).toBe(true);
    expect(match(card({ assignee: "Ana" }), f({ assignee: UNASSIGNED }))).toBe(false);
  });

  it("matches any selected tag", () => {
    expect(match(card({ tagIds: ["a", "b"] }), f({ tagIds: ["b", "z"] }))).toBe(true);
    expect(match(card({ tagIds: ["a"] }), f({ tagIds: ["z"] }))).toBe(false);
  });

  it("filters by due window", () => {
    expect(match(card({ dueDate: "2026-10-01" }), f({ due: "overdue" }))).toBe(true);
    expect(match(card({ dueDate: "2026-10-09" }), f({ due: "overdue" }))).toBe(false);
    expect(match(card({ dueDate: "2026-10-09" }), f({ due: "week" }))).toBe(true);
    expect(match(card({ dueDate: "2026-11-09" }), f({ due: "week" }))).toBe(false);
    expect(match(card({ dueDate: "2026-10-01" }), f({ due: "week" }))).toBe(false);
    expect(match(card({}), f({ due: "none" }))).toBe(true);
    expect(match(card({}), f({ due: "week" }))).toBe(false);
  });

  it("blocked-only requires an open blocker", () => {
    const c = card({ blockedByIds: ["b1"] });
    expect(match(c, f({ blockedOnly: true }), new Set(["b1"]))).toBe(true);
    expect(match(c, f({ blockedOnly: true }), new Set())).toBe(false);
  });

  it("combines criteria with text search", () => {
    const c = card({ title: "Fix login", priority: "high", assignee: "Ana" });
    expect(match(c, f({ text: "login", priorities: ["high"], assignee: "Ana" }))).toBe(true);
    expect(match(c, f({ text: "logout", priorities: ["high"] }))).toBe(false);
  });
});

describe("helpers", () => {
  it("counts non-text criteria", () => {
    expect(activeCriteriaCount(f({ text: "x", assignee: "a", blockedOnly: true }))).toBe(2);
  });
  it("lists distinct sorted assignees", () => {
    expect(assigneeOptions([card({ assignee: "Bo" }), card({ assignee: "Ana" }), card({ assignee: "Bo " }), card({})]).map((o) => o.value)).toEqual(["Ana", "Bo"]);
  });
});

describe("assignees and People", () => {
  const people = new Map([["p1", "Ana"]]);
  const linked = card({ assignee: "Ana", ownerPersonId: "p1" });
  const typed = card({ assignee: "Ana" });
  const claimed = card({ assignee: "Claude Code", ownerPersonId: "p1" });
  const ana = f({ assignee: personFilterValue("p1") });
  const matchWith = (c: TaskCard, flt: BoardFilter, names = people) => cardMatchesFilter(c, flt, new Set(), NOW, names);

  it("lists a person once, covering linked and typed cards", () => {
    expect(assigneeOptions([linked, typed, claimed], people)).toEqual([
      { value: personFilterValue("p1"), label: "Ana" },
      { value: "Claude Code", label: "Claude Code" },
    ]);
  });

  it("matches a person by owner link or typed name", () => {
    expect([linked, typed, claimed].map((c) => matchWith(c, ana))).toEqual([true, true, true]);
    expect(matchWith(card({ assignee: "Ana", ownerPersonId: "p2" }), ana)).toBe(true);
    expect(matchWith(card({ assignee: "Bo" }), ana)).toBe(false);
  });

  it("keeps matching linked cards after a rename", () => {
    expect(matchWith(card({ assignee: "Ana Ruiz", ownerPersonId: "p1" }), ana, new Map([["p1", "Ana Ruiz"]]))).toBe(true);
  });

  it("lists a name once when a card linked to someone else shows it", () => {
    const both = new Map([["p1", "Ana"], ["p2", "Bo"]]);
    const cards = [card({ assignee: "Bo" }), card({ assignee: "Bo", ownerPersonId: "p1" })];
    expect(assigneeOptions(cards, both)).toEqual([{ value: personFilterValue("p2"), label: "Bo" }]);
    expect(cards.map((c) => matchWith(c, f({ assignee: personFilterValue("p2") }), both))).toEqual([true, true]);
  });

  it("treats a saved plain name like picking that person", () => {
    expect([linked, typed, claimed].map((c) => matchWith(c, f({ assignee: "Ana" })))).toEqual([true, true, true]);
  });

  it("covers both owners of a shared name", () => {
    const both = new Map([["p1", "Ana"], ["p2", "Ana"]]);
    const cards = [card({ ownerPersonId: "p1" }), card({ ownerPersonId: "p2" })];
    expect(assigneeOptions(cards, both)).toEqual([{ value: "Ana", label: "Ana" }]);
    expect(cards.map((c) => matchWith(c, f({ assignee: "Ana" }), both))).toEqual([true, true]);
  });

  it("lists a shared name as text even when only one of them has a card", () => {
    const both = new Map([["p1", "Ana"], ["p2", "Ana"]]);
    const owned = card({ ownerPersonId: "p1" });
    const other = card({ assignee: "Claude Code", ownerPersonId: "p2" });
    expect(assigneeOptions([owned], both)).toEqual([{ value: "Ana", label: "Ana" }]);
    expect([owned, other].map((c) => matchWith(c, f({ assignee: "Ana" }), both))).toEqual([true, true]);
  });

  it("leaves a name two people share as typed text", () => {
    expect(assigneeOptions([typed], new Map([["p1", "Ana"], ["p2", "Ana"]]))).toEqual([{ value: "Ana", label: "Ana" }]);
  });
});
