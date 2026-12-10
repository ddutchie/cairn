import { describe, expect, it } from "vitest";
import { activeFilePath, closeTab, folderOfPath, keepTab, openTab, switchFolder, tabVisibleIn, visibleTabs, type WorkbenchTabsState } from "./workbench-tabs";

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

describe("workbench folders", () => {
  const MAIN = "/repo";
  const WT = "/data/worktrees/repo-1/abc";
  const folders = [MAIN, WT];
  const tab = (path: string) => ({ key: `file:${path}`, item: file(path), preview: false });

  it("places a path in the longest folder that holds it", () => {
    expect(folderOfPath("/repo/src/a.ts", folders)).toBe(MAIN);
    expect(folderOfPath(`${WT}/src/a.ts`, folders)).toBe(WT);
    expect(folderOfPath("/repository/a.ts", folders)).toBeNull();
    expect(folderOfPath("/repo/nested/x", ["/repo", "/repo/nested"])).toBe("/repo/nested");
    expect(folderOfPath("C:\\repo\\a.ts", ["C:\\repo"])).toBe("C:\\repo");
  });

  it("shows a folder's files, and notes and outside files everywhere", () => {
    const tabs = [tab("/repo/a.ts"), tab(`${WT}/a.ts`), { key: "note:n", item: { kind: "note" as const, id: "n" }, preview: false }, tab("/elsewhere/b.ts")];
    expect(visibleTabs(tabs, MAIN, folders).map((t) => t.key)).toEqual(["file:/repo/a.ts", "note:n", "file:/elsewhere/b.ts"]);
    expect(visibleTabs(tabs, WT, folders).map((t) => t.key)).toEqual([`file:${WT}/a.ts`, "note:n", "file:/elsewhere/b.ts"]);
    expect(tabVisibleIn(tabs[1], null, folders)).toBe(true);
  });

  it("a preview replaces only a preview the strip shows", () => {
    const inMain = (t: { item: { kind: string; path?: string } }) => tabVisibleIn(t as never, MAIN, folders);
    let s = openTab(empty, file(`${WT}/a.ts`), { preview: true });
    s = openTab(s, file("/repo/b.ts"), { preview: true, visible: inMain });
    expect(keys(s)).toEqual([`file:${WT}/a.ts*`, "file:/repo/b.ts*"]);
    s = openTab(s, file("/repo/c.ts"), { preview: true, visible: inMain });
    expect(keys(s)).toEqual([`file:${WT}/a.ts*`, "file:/repo/c.ts*"]);
  });

  it("closing the active tab selects a shown neighbour", () => {
    const inMain = (t: { item: { kind: string } }) => tabVisibleIn(t as never, MAIN, folders);
    const s = { tabs: [tab("/repo/a.ts"), tab(`${WT}/x.ts`), tab("/repo/b.ts")], activeKey: "file:/repo/b.ts" };
    expect(closeTab(s, "file:/repo/b.ts", inMain).activeKey).toBe("file:/repo/a.ts");
    expect(closeTab({ ...s, activeKey: "file:/repo/a.ts" }, "file:/repo/a.ts", inMain).activeKey).toBe("file:/repo/b.ts");
  });

  it("switching folders remembers and restores each folder's selected tab", () => {
    const tabs = [tab("/repo/a.ts"), tab("/repo/b.ts"), tab(`${WT}/x.ts`), tab(`${WT}/y.ts`)];
    // Into the worktree for the first time: its last file.
    let r = switchFolder({ tabs, activeKey: "file:/repo/a.ts" }, MAIN, WT, folders, {});
    expect(r.activeKey).toBe(`file:${WT}/y.ts`);
    expect(r.remembered[MAIN]).toBe("file:/repo/a.ts");
    // Back to the checkout: the tab it had.
    r = switchFolder({ tabs, activeKey: `file:${WT}/x.ts` }, WT, MAIN, folders, r.remembered);
    expect(r.activeKey).toBe("file:/repo/a.ts");
    expect(r.remembered[WT]).toBe(`file:${WT}/x.ts`);
  });

  it("the first folder keeps what is selected when it shows there", () => {
    const tabs = [tab("/repo/a.ts"), tab("/repo/b.ts")];
    expect(switchFolder({ tabs, activeKey: "file:/repo/a.ts" }, null, MAIN, folders, {}).activeKey).toBe("file:/repo/a.ts");
  });
});
