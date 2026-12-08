import { describe, it, expect } from "vitest";
import { pickActiveProjectId } from "./active-project";

const live = (id: string) => ({ id });
const archived = (id: string) => ({ id, archivedAt: "2026-12-08T00:00:00Z" });

describe("pickActiveProjectId", () => {
  it("reopens the saved project on startup while it is live", () => {
    expect(pickActiveProjectId([live("a"), live("b")], { isRefresh: false, current: null, saved: "b" })).toBe("b");
  });

  it("never reopens a saved project that is archived", () => {
    expect(pickActiveProjectId([archived("a"), live("b")], { isRefresh: false, current: null, saved: "a" })).toBe("b");
  });

  it("selects nothing when every project is archived", () => {
    expect(pickActiveProjectId([archived("a"), archived("b")], { isRefresh: false, current: null, saved: "a" })).toBeNull();
  });

  it("keeps the current project on refresh, and moves off it once archived", () => {
    expect(pickActiveProjectId([live("a"), live("b")], { isRefresh: true, current: "b", saved: null })).toBe("b");
    expect(pickActiveProjectId([live("a"), archived("b")], { isRefresh: true, current: "b", saved: null })).toBe("a");
  });

  it("falls back to the first live project, skipping archived ones", () => {
    expect(pickActiveProjectId([archived("a"), live("b"), live("c")], { isRefresh: false, current: null, saved: null })).toBe("b");
  });
});
