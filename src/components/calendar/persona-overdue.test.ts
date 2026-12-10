/**
 * Persona check S4 (electron/persona-evals/README.md): "what slipped this
 * week?" must match the Calendar's overdue tray card for card. This side runs
 * Sam's seeded board through the tray's own bucketing, filtered the way
 * CalendarView filters it (archived cards out, done-column cards never
 * overdue). electron/persona-evals/persona.test.ts holds the assistant's tool
 * results to the same SAM_EXPECTED_OVERDUE list, so the two can't drift apart.
 */
import { describe, expect, it } from "vitest";
import type { TaskCard } from "@/types";
import { bucketByDate } from "./calendar-utils";
import { PERSONA_TODAY, SAM, SAM_CARDS, SAM_EXPECTED_OVERDUE, dayOffset } from "../../../shared/persona-evals/personas-data";

describe("S4 Sam: the Calendar's overdue tray", () => {
  it("shows exactly the cards the persona fixture expects", () => {
    const cards: TaskCard[] = SAM_CARDS.map((c, order) => ({
      id: c.id,
      columnId: `${SAM.project}-${c.column}`,
      projectId: SAM.project,
      workspaceId: SAM.ws,
      title: c.title,
      tagIds: [],
      priority: c.priority ?? "medium",
      dueDate: c.due === undefined ? undefined : dayOffset(c.due),
      linkedNoteIds: [],
      blockedByIds: c.blockedBy ?? [],
      order,
      archivedAt: c.archived ? PERSONA_TODAY.toISOString() : undefined,
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
      version: 0,
    }));
    const live = cards.filter((c) => !c.archivedAt);
    const isDone = (c: TaskCard) => c.columnId === `${SAM.project}-done`;
    const { overdue } = bucketByDate(live, PERSONA_TODAY, isDone);
    expect(overdue.map((c) => c.id).sort()).toEqual([...SAM_EXPECTED_OVERDUE].sort());
  });
});
