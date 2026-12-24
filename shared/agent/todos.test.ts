import { describe, expect, it } from "vitest";
import { readTodos, todoProgress } from "./todos";

describe("readTodos", () => {
  it("keeps well-formed items and defaults an unknown status to pending", () => {
    expect(readTodos([{ content: "a", status: "completed" }, { content: "b", status: "nope" }, { status: "pending" }, null]))
      .toEqual([{ content: "a", status: "completed" }, { content: "b", status: "pending" }]);
    expect(readTodos("a")).toEqual([]);
  });
});

describe("todoProgress", () => {
  it("names the item in progress, else the next pending, else the last done", () => {
    const done = { content: "a", status: "completed" } as const;
    const next = { content: "b", status: "pending" } as const;
    const now = { content: "c", status: "in_progress" } as const;
    expect(todoProgress([done, next, now])).toEqual({ done: 1, total: 3, active: now });
    expect(todoProgress([done, next]).active).toBe(next);
    expect(todoProgress([done]).active).toBe(done);
  });
});
