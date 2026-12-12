import { describe, expect, it } from "vitest";
import { askTaskPreview, createFromPreview, dismissTaskPreview, getPreviewRows, setPreviewRows, taskPreviewVoiceCard, type PendingTaskPreview } from "./task-preview-store";

const rows = (titles: string[]) => titles.map((title) => ({ title, keep: true }));

describe("task preview store", () => {
  it("hands the kept drafts to the waiting tool, and nothing on dismiss", async () => {
    const kept = askTaskPreview({ projectName: "Garden", rows: rows(["A"]) });
    expect(createFromPreview([{ title: "A" }])).toBe(true);
    await expect(kept).resolves.toEqual({ drafts: [{ title: "A" }] });

    const dropped = askTaskPreview({ projectName: "Garden", rows: rows(["A"]) });
    expect(dismissTaskPreview()).toBe(true);
    await expect(dropped).resolves.toEqual({ dismissed: true });
    expect(dismissTaskPreview()).toBe(false);
  });

  it("keeps edits made in the open card until it settles", async () => {
    const p = askTaskPreview({ projectName: "Garden", rows: rows(["A"]) });
    const pending: PendingTaskPreview = { id: 7, projectName: "Garden", rows: rows(["A"]) };
    setPreviewRows(7, rows(["A, edited"]));
    expect(getPreviewRows(pending)[0].title).toBe("A, edited");
    dismissTaskPreview();
    await p;
    expect(getPreviewRows(pending)[0].title).toBe("A");
  });

  it("reads as a card for the voice, with an id no confirm card uses", () => {
    const card = taskPreviewVoiceCard({ id: 3, projectName: "Garden", rows: rows(["A", "B", "C", "D", "E", "F", "G"]) });
    expect(card.id).toBe(-3);
    expect(card.title).toBe("Create 7 tasks in Garden?");
    expect(card.detail).toBe("A, B, C, D, E, and 2 more");
    expect(taskPreviewVoiceCard({ id: 1, projectName: "Garden", rows: rows(["A"]) }).title).toBe("Create this task in Garden?");
  });
});
