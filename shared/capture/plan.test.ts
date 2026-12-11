import { describe, expect, it } from "vitest";
import { planCommit } from "./plan";

const tasks = [{ title: "Call plumber", dueDate: "2026-12-12" }, { title: "Buy tiles" }];

describe("planCommit", () => {
  it("keeps tasks when the project has a board", () => {
    expect(planCommit({ note: null, tasks }, true)).toEqual({ note: null, tasks });
  });
  it("folds tasks into the note as a checklist when there is no board", () => {
    const out = planCommit({ note: { title: "Kitchen", body: "Notes" }, tasks }, false);
    expect(out.tasks).toEqual([]);
    expect(out.note).toEqual({ title: "Kitchen", body: "Notes\n\n- [ ] Call plumber (due 2026-12-12)\n- [ ] Buy tiles" });
  });
  it("makes a checklist note from the first task when there is no note", () => {
    const out = planCommit({ note: null, tasks }, false);
    expect(out.note?.title).toBe("Call plumber");
    expect(out.note?.body).toContain("- [ ] Buy tiles");
  });
});
