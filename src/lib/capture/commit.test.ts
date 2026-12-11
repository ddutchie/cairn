import { describe, expect, it } from "vitest";
import { applyCaptureEdits, commitCapture, describeCommit, undoCapture, type CaptureStore } from "./commit";
import type { CaptureProposal } from "../../../shared/capture/types";
import type { BoardColumn, Note, Tag, TaskCard } from "@/types";

function fakeStore(columns: BoardColumn[] = []) {
  const calls: string[] = [];
  const tags: Tag[] = [{ id: "t-home", workspaceId: "w", name: "Home", color: "#000" }];
  let n = 0;
  const store: CaptureStore = {
    projects: [{ id: "p1", name: "Kitchen", workspaceId: "w" }],
    tags,
    getProjectColumns: () => columns,
    createTag: (workspaceId, name, color) => {
      const tag = { id: `t-${name}`, workspaceId, name, color: color ?? "" };
      calls.push(`tag ${name}`);
      return tag;
    },
    createNote: (projectId, title, _type, _folder, content) => {
      calls.push(`note ${projectId} ${title} :: ${content}`);
      return { id: "n-new" } as Note;
    },
    updateNote: (id, patch) => calls.push(`updateNote ${id} ${JSON.stringify(patch)}`),
    deleteNote: (id) => calls.push(`deleteNote ${id}`),
    createCard: (columnId, projectId, title, extras) => {
      calls.push(`card ${columnId} ${title}${extras?.dueDate ? ` due ${extras.dueDate}` : ""}`);
      return { id: `c${++n}` } as TaskCard;
    },
    updateCard: (id, patch) => calls.push(`updateCard ${id} ${JSON.stringify(patch)}`),
    deleteCard: (id) => calls.push(`deleteCard ${id}`),
    linkNoteToCard: (noteId, cardId) => calls.push(`link ${noteId} ${cardId}`),
  };
  return { store, calls };
}

const col = (id: string, type: string, order: number) => ({ id, type, order, name: id }) as BoardColumn;

const proposal: CaptureProposal = {
  projectId: "p1",
  note: { title: "Tiles", body: "Grey or white" },
  tasks: [{ title: "Call plumber", dueDate: "2026-12-12", priority: "high" }, { title: "Buy grout", columnType: "todo" }],
  tagNames: ["home", "reno"],
  linkNoteIds: ["n-old"],
  reason: "Kitchen notes",
  source: "ai",
};

describe("commitCapture", () => {
  it("creates the note and cards, reuses and creates tags, and links everything", () => {
    const { store, calls } = fakeStore([col("todo", "todo", 1), col("back", "backlog", 0)]);
    const result = commitCapture(store, proposal);
    expect(result).toEqual({ projectId: "p1", projectName: "Kitchen", noteId: "n-new", cardIds: ["c1", "c2"] });
    expect(calls).toEqual([
      "tag reno",
      "note p1 Tiles :: Grey or white",
      'updateNote n-new {"tagIds":["t-home","t-reno"]}',
      "card back Call plumber due 2026-12-12",
      'updateCard c1 {"priority":"high","tagIds":["t-home","t-reno"]}',
      "link n-new c1",
      "link n-old c1",
      "card todo Buy grout",
      'updateCard c2 {"tagIds":["t-home","t-reno"]}',
      "link n-new c2",
      "link n-old c2",
    ]);
  });

  it("folds cards into the note when the project has no board", () => {
    const { store, calls } = fakeStore([]);
    const result = commitCapture(store, { ...proposal, tagNames: [] });
    expect(result.cardIds).toEqual([]);
    expect(calls[0]).toContain("- [ ] Call plumber (due 2026-12-12)");
  });

  it("removes what it made when a write fails midway", () => {
    const { store, calls } = fakeStore([col("back", "backlog", 0)]);
    store.linkNoteToCard = () => { throw new Error("boom"); };
    expect(() => commitCapture(store, { ...proposal, tagNames: [] })).toThrow("boom");
    expect(calls.slice(-2)).toEqual(["deleteCard c1", "deleteNote n-new"]);
  });

  it("rejects a project that no longer exists", () => {
    const { store } = fakeStore();
    expect(() => commitCapture(store, { ...proposal, projectId: "gone" })).toThrow("no longer exists");
  });
});

describe("undoCapture / describeCommit", () => {
  it("deletes what was made and describes it", () => {
    const { store, calls } = fakeStore();
    undoCapture(store, { noteId: "n", cardIds: ["a"] });
    expect(calls).toEqual(["deleteCard a", "deleteNote n"]);
    expect(describeCommit({ noteId: "n", cardIds: ["a", "b"] })).toBe("a note and 2 cards");
    expect(describeCommit({ noteId: null, cardIds: ["a"] })).toBe("1 card");
    expect(describeCommit({ noteId: "n", cardIds: [] })).toBe("a note");
  });
});

describe("applyCaptureEdits", () => {
  const reviewed: CaptureProposal = {
    projectId: "p1",
    note: { title: "Tiles", body: "Grey or white\n\nRelated: [[Tile quotes]], [[Grout]]" },
    tasks: [{ title: "Call the tiler" }, { title: "Buy grout" }],
    tagNames: ["Home"],
    linkNoteIds: ["n-quotes", "n-grout"],
    reason: "Mentions tiles",
    source: "ai",
  };
  const titles = new Map([["n-quotes", "Tile quotes"], ["n-grout", "Grout"]]);

  it("keeps the proposal as it is when nothing was changed", () => {
    const edits = { projectId: "p1", noteTitle: "Tiles", keepTask: [true, true], tagNames: ["Home"], linkNoteIds: ["n-quotes", "n-grout"] };
    expect(applyCaptureEdits(reviewed, edits, titles)).toEqual(reviewed);
  });

  it("applies the project, title, kept cards and tags the user chose", () => {
    const edits = { projectId: "p2", noteTitle: "  ", keepTask: [false, true], tagNames: [], linkNoteIds: ["n-quotes", "n-grout"] };
    const out = applyCaptureEdits(reviewed, edits, titles);
    expect(out.projectId).toBe("p2");
    expect(out.note!.title).toBe("Tiles");
    expect(out.tasks).toEqual([{ title: "Buy grout" }]);
    expect(out.tagNames).toEqual([]);
  });

  it("takes a removed link out of the note's Related line too", () => {
    const edits = { projectId: "p1", noteTitle: "Tiles", keepTask: [true, true], tagNames: ["Home"], linkNoteIds: ["n-grout"] };
    const out = applyCaptureEdits(reviewed, edits, titles);
    expect(out.linkNoteIds).toEqual(["n-grout"]);
    expect(out.note!.body).toBe("Grey or white\n\nRelated: [[Grout]]");
  });

  it("drops links to notes that are gone", () => {
    const edits = { projectId: "p1", noteTitle: "Tiles", keepTask: [true, true], tagNames: ["Home"], linkNoteIds: ["n-quotes", "n-grout"] };
    expect(applyCaptureEdits(reviewed, edits, new Map([["n-grout", "Grout"]])).linkNoteIds).toEqual(["n-grout"]);
  });
});
