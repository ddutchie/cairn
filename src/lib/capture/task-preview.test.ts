import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPreviewTasks, previewOutcome, projectCardTitles, rememberPreviewOutcome } from "./task-preview";
import type { CaptureStore } from "./commit";
import type { BoardColumn, Note, TaskCard } from "@/types";

function fakeStore(columns: BoardColumn[]) {
  const calls: string[] = [];
  let n = 0;
  const store: CaptureStore = {
    projects: [{ id: "p1", name: "Launch", workspaceId: "w" }],
    tags: [],
    getProjectColumns: () => columns,
    createTag: () => { throw new Error("no tags here"); },
    createNote: () => { throw new Error("no note here"); return {} as Note; },
    updateNote: () => {},
    deleteNote: () => {},
    createCard: (columnId, _p, title) => { calls.push(`card ${columnId} ${title}`); return { id: `c${++n}` } as TaskCard; },
    updateCard: () => {},
    deleteCard: (id) => calls.push(`delete ${id}`),
    linkNoteToCard: (noteId, cardId) => calls.push(`link ${noteId} ${cardId}`),
  };
  return { store, calls };
}

const col = (id: string, type: string, order: number) => ({ id, type, order, name: id }) as BoardColumn;

describe("createPreviewTasks", () => {
  it("creates only the kept drafts, in the target column, linked to the note", () => {
    const { store, calls } = fakeStore([col("back", "backlog", 0), col("todo", "todo", 1)]);
    const ids = createPreviewTasks(store, { projectId: "p1", linkNoteId: "n1", columnType: "todo" }, [{ title: "Email the list" }, { title: "Later", columnType: "backlog" }]);
    expect(ids).toEqual(["c1", "c2"]);
    expect(calls).toEqual(["card todo Email the list", "link n1 c1", "card back Later", "link n1 c2"]);
  });

  it("creates nothing for no drafts, and refuses a project without columns", () => {
    expect(createPreviewTasks(fakeStore([]).store, { projectId: "p1" }, [])).toEqual([]);
    expect(() => createPreviewTasks(fakeStore([]).store, { projectId: "p1" }, [{ title: "a" }])).toThrow("no board columns");
  });

  it("lists a project's live card titles", () => {
    expect(projectCardTitles([
      { projectId: "p1", title: "A" }, { projectId: "p1", title: "Gone", archivedAt: "2026-01-01" }, { projectId: "p2", title: "B" },
    ], "p1")).toEqual(["A"]);
  });
});

describe("preview outcomes", () => {
  afterEach(() => vi.unstubAllGlobals());
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
      clear: () => data.clear(),
    });
  });

  it("remembers what happened to a call's preview", () => {
    expect(previewOutcome("call1")).toBeUndefined();
    rememberPreviewOutcome("call1", { status: "created", cardIds: ["c1"] });
    rememberPreviewOutcome("call2", { status: "dismissed" });
    expect(previewOutcome("call1")).toEqual({ status: "created", cardIds: ["c1"] });
    expect(previewOutcome("call2")).toEqual({ status: "dismissed" });
    expect(previewOutcome(undefined)).toBeUndefined();
  });

  it("survives junk in storage", () => {
    localStorage.setItem("cairn.taskPreview.v1", "{not json");
    expect(previewOutcome("call1")).toBeUndefined();
  });
});
