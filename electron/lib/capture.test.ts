import { beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import { makeDb, seedProject, seedWorkspace } from "../test-support/db";
import { createColumn } from "../db/board-queries";
import { createNote } from "../db/notes-queries";
import { createTag } from "../db/tags-queries";
import { updateProject } from "../db/workspace-queries";
import { buildCaptureContext, proposeCapture, type CaptureDeps } from "./capture";

let db: Database.Database;

beforeEach(() => {
  db = makeDb();
  seedWorkspace(db);
  seedProject(db, "ws1", "kitchen", "Kitchen");
  seedProject(db, "ws1", "work", "Work");
  seedProject(db, "ws1", "old", "Old stuff");
  updateProject(db, "old", { archivedAt: new Date().toISOString() });
  createColumn(db, { id: "k-back", projectId: "kitchen", workspaceId: "ws1", name: "Backlog", type: "backlog", order: 0 });
  createNote(db, { id: "n-tiles", projectId: "kitchen", workspaceId: "ws1", title: "Tile options", content: "Grout colours for the kitchen tiles" });
  createNote(db, { id: "n-standup", projectId: "work", workspaceId: "ws1", title: "Standup notes", content: "Sprint" });
  createTag(db, { id: "t1", workspaceId: "ws1", name: "home", color: "#000" });
});

const deps = (over: Partial<CaptureDeps> = {}): CaptureDeps => ({
  related: async () => [],
  ask: async () => null,
  ...over,
});

describe("buildCaptureContext and #no-ai notes", () => {
  it("never offers a no-ai note as a candidate", async () => {
    createTag(db, { id: "t-noai", workspaceId: "ws1", name: "no-ai", color: "#000" });
    db.prepare("UPDATE notes SET tag_ids = ? WHERE id = 'n-tiles'").run(JSON.stringify(["t-noai"]));
    const ctx = await buildCaptureContext(db, { workspaceId: "ws1", text: "new tiles" }, deps({
      related: async () => [{ noteId: "n-tiles", title: "Tile options", score: 0.85 }],
    }));
    expect(ctx.candidates).toEqual([]);
  });
});

describe("buildCaptureContext", () => {
  it("lists live projects with columns, tags, and the project on screen", async () => {
    const ctx = await buildCaptureContext(db, { workspaceId: "ws1", text: "x", activeProjectId: "work" }, deps());
    expect(ctx.projects.map((p) => p.id).sort()).toEqual(["kitchen", "work"]);
    expect(ctx.projects.find((p) => p.id === "kitchen")?.columns).toEqual([{ id: "k-back", name: "Backlog", type: "backlog" }]);
    expect(ctx.tags).toEqual(["home"]);
    expect(ctx.recentProjectId).toBe("work");
    expect(ctx.today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("turns semantic hits into ranked candidates in known projects", async () => {
    const ctx = await buildCaptureContext(db, { workspaceId: "ws1", text: "new tiles" }, deps({
      related: async () => [
        { noteId: "n-tiles", title: "Tile options", score: 0.85 },
        { noteId: "missing", title: "Gone", score: 0.9 },
      ],
    }));
    expect(ctx.candidates).toHaveLength(1);
    expect(ctx.candidates[0].projectId).toBe("kitchen");
    expect(ctx.candidates[0].rank).toBeGreaterThan(0.8);
    expect(ctx.projectScores[0].projectId).toBe("kitchen");
  });

  it("falls back to keyword search when semantic search fails", async () => {
    const ctx = await buildCaptureContext(db, { workspaceId: "ws1", text: "pick grout for tiles" }, deps({
      related: async () => { throw new Error("no embeddings"); },
    }));
    expect(ctx.candidates.map((c) => c.noteId)).toContain("n-tiles");
  });
});

describe("proposeCapture", () => {
  it("validates the model's JSON against the workspace", async () => {
    const p = await proposeCapture(db, { workspaceId: "ws1", text: "Buy grout tomorrow" }, deps({
      related: async () => [{ noteId: "n-tiles", title: "Tile options", score: 0.85 }],
      ask: async () => '```json\n{"projectId":"kitchen","tasks":[{"title":"Buy grout"}],"tagNames":["home"],"linkNoteIds":["n-tiles","n-fake"],"reason":"Kitchen reno"}\n```',
    }));
    expect(p).toMatchObject({ projectId: "kitchen", source: "ai", tagNames: ["home"], linkNoteIds: ["n-tiles"], reason: "Kitchen reno" });
    expect(p?.tasks).toEqual([{ title: "Buy grout" }]);
  });

  it("proposes a plain note when AI isn't set up", async () => {
    const p = await proposeCapture(db, { workspaceId: "ws1", text: "Remember to call Sam", activeProjectId: "work" }, deps());
    expect(p).toMatchObject({ projectId: "work", source: "fallback", note: { title: "Remember to call Sam" } });
  });

  it("proposes a plain note when the model fails or replies with junk", async () => {
    const failed = await proposeCapture(db, { workspaceId: "ws1", text: "hello" }, deps({ ask: async () => { throw new Error("offline"); } }));
    expect(failed?.source).toBe("fallback");
    const junk = await proposeCapture(db, { workspaceId: "ws1", text: "hello" }, deps({ ask: async () => "I can't help" }));
    expect(junk?.source).toBe("fallback");
  });

  it("returns null with no projects or no text", async () => {
    expect(await proposeCapture(db, { workspaceId: "ws1", text: "   " }, deps())).toBeNull();
    const empty = makeDb();
    seedWorkspace(empty);
    expect(await proposeCapture(empty, { workspaceId: "ws1", text: "hi" }, deps())).toBeNull();
  });
});
