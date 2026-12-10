import { describe, expect, it } from "vitest";
import { activeFilePath, closeTab, keepTab, openTab, type WorkbenchTabsState } from "./workbench-tabs";

const empty: WorkbenchTabsState = { tabs: [], activeKey: null };
const file = (path: string) => ({ kind: "file" as const, path });
const keys = (s: WorkbenchTabsState) => s.tabs.map((t) => `${t.key}${t.preview ? "*" : ""}`);

describe("workbench tabs", () => {
  it("a preview replaces the previous preview, in its place", () => {
    let s = openTab(empty, file("/a.ts"));
    s = openTab(s, file("/b.ts"), { preview: true });
    s = openTab(s, file("/c.ts"));
    s = openTab(s, { kind: "note", id: "n1" }, { preview: true });
    expect(keys(s)).toEqual(["file:/a.ts", "note:n1*", "file:/c.ts"]);
    expect(s.activeKey).toBe("note:n1");
  });

  it("opening an open item selects it; opening it for keeps keeps it", () => {
    let s = openTab(empty, file("/a.ts"), { preview: true });
    s = openTab(s, file("/b.ts"));
    s = openTab(s, file("/a.ts"), { preview: true });
    expect(keys(s)).toEqual(["file:/a.ts*", "file:/b.ts"]);
    expect(s.activeKey).toBe("file:/a.ts");
    s = openTab(s, file("/a.ts"));
    expect(keys(s)).toEqual(["file:/a.ts", "file:/b.ts"]);
  });

  it("a kept preview is no longer replaced", () => {
    let s = openTab(empty, { kind: "task", id: "t1" }, { preview: true });
    s = keepTab(s, "task:t1");
    s = openTab(s, { kind: "task", id: "t2" }, { preview: true });
    expect(keys(s)).toEqual(["task:t1", "task:t2*"]);
  });

  it("closing the active tab selects its neighbour", () => {
    let s = openTab(empty, file("/a.ts"));
    s = openTab(s, file("/b.ts"));
    s = openTab(s, file("/c.ts"));
    s = { ...s, activeKey: "file:/b.ts" };
    s = closeTab(s, "file:/b.ts");
    expect(s.activeKey).toBe("file:/c.ts");
    s = closeTab(s, "file:/c.ts");
    expect(s.activeKey).toBe("file:/a.ts");
    s = closeTab(s, "file:/a.ts");
    expect(s).toEqual(empty);
  });

  it("activeFilePath is the selected file, not a note", () => {
    let s = openTab(empty, file("/a.ts"));
    expect(activeFilePath(s)).toBe("/a.ts");
    s = openTab(s, { kind: "note", id: "n1" });
    expect(activeFilePath(s)).toBeNull();
  });
});
