/**
 * Project scopes: a device that keeps only some projects of a workspace.
 * See ./scope.ts and the engine's exportOplog / applyRemote / pruneToScope.
 */
import { describe, it, expect } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { applySchema } from "../../electron/db/schema";
import { SyncEngine, type OplogEntry } from "./engine";
import { SCOPE_RULES } from "./scope";
import { SYNCABLE_TABLES } from "./schema";

function clockFrom(start: number) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

function makeDevice(deviceId: string, start: number) {
  const clock = clockFrom(start);
  const db = new BetterSqlite3(":memory:");
  applySchema(db);
  const engine = new SyncEngine(db, deviceId, { now: clock.now });
  return { db, engine, clock };
}

const P1 = { projects: ["p1"] };

/** A workspace with two projects, a tag each plus a shared one, an image, a person and a writing style. */
function seedTwoProjects(engine: SyncEngine) {
  const t = { created_at: "t", updated_at: "t" };
  engine.put("workspaces", { id: "ws1", name: "WS", ...t });
  engine.put("tags", { id: "tag-shared", workspace_id: "ws1", name: "shared" });
  engine.put("tags", { id: "tag-p1", workspace_id: "ws1", name: "one" });
  engine.put("tags", { id: "tag-p2", workspace_id: "ws1", name: "two" });
  engine.put("tags", { id: "tag-unused", workspace_id: "ws1", name: "unused" });
  for (const p of ["p1", "p2"]) {
    engine.put("projects", { id: p, workspace_id: "ws1", name: p, ...t });
    engine.put("board_columns", { id: `c-${p}`, project_id: p, workspace_id: "ws1", name: "Todo", type: "todo", ...t });
    engine.put("task_cards", {
      id: `k-${p}`, column_id: `c-${p}`, project_id: p, workspace_id: "ws1", title: `card ${p}`,
      tag_ids: JSON.stringify([`tag-${p}`]), ...t,
    });
  }
  engine.put("notes", {
    id: "n1", project_id: "p1", workspace_id: "ws1", title: "One", content: "see ![[diagram.png]]",
    content_text: "", tag_ids: JSON.stringify(["tag-shared"]), ...t,
  });
  engine.put("notes", {
    id: "n2", project_id: "p2", workspace_id: "ws1", title: "Two", content: "see ![[secret.png]]",
    content_text: "", tag_ids: JSON.stringify(["tag-shared"]), ...t,
  });
  const hash = "a".repeat(64);
  engine.put("attachments", { id: "att-1", workspace_id: "ws1", hash, name: "diagram.png", ext: "png", ...t });
  engine.put("attachments", { id: "att-2", workspace_id: "ws1", hash: "b".repeat(64), name: "secret.png", ext: "png", ...t });
  engine.put("people", { id: "pe1", workspace_id: "ws1", name: "Ana", ...t });
  engine.put("user_style", { id: "style", source: "none", updated_at: "t" });
}

const ids = (entries: OplogEntry[], entity: string) =>
  entries.filter((e) => e.entity === entity).map((e) => e.entity_id).sort();

function liveIds(db: Database.Database, table: string): string[] {
  return (db.prepare(`SELECT id FROM ${table} WHERE deleted_at IS NULL ORDER BY id`).all() as Array<{ id: string }>).map(
    (r) => r.id,
  );
}

function allIds(db: Database.Database, table: string): string[] {
  return (db.prepare(`SELECT id FROM ${table} ORDER BY id`).all() as Array<{ id: string }>).map((r) => r.id);
}

describe("project scopes", () => {
  it("has a rule for every synced table", () => {
    for (const table of SYNCABLE_TABLES) expect(SCOPE_RULES[table]).toBeDefined();
  });

  it("exports everything when no scope is given", () => {
    const A = makeDevice("A", 1_000_000);
    seedTwoProjects(A.engine);
    expect(A.engine.exportOplog({})).toEqual(A.engine.exportOplog());
  });

  it("exports only one project's rows, the tags they use and the images they embed", () => {
    const A = makeDevice("A", 1_000_000);
    seedTwoProjects(A.engine);
    const out = A.engine.exportOplog({ scope: P1 });
    expect(ids(out, "workspaces")).toEqual(["ws1"]);
    expect(ids(out, "projects")).toEqual(["p1"]);
    expect(ids(out, "board_columns")).toEqual(["c-p1"]);
    expect(ids(out, "task_cards")).toEqual(["k-p1"]);
    expect(ids(out, "notes")).toEqual(["n1"]);
    expect(ids(out, "tags")).toEqual(["tag-p1", "tag-shared"]);
    expect(ids(out, "attachments")).toEqual(["att-1"]);
    expect(ids(out, "people")).toEqual([]);
    expect(ids(out, "user_style")).toEqual([]);
  });

  it("an empty scope exports only the workspace row", () => {
    const A = makeDevice("A", 1_000_000);
    seedTwoProjects(A.engine);
    const out = A.engine.exportOplog({ scope: { projects: [] } });
    expect(out.map((e) => e.entity)).toEqual(["workspaces"]);
  });

  it("a scoped device applies only its projects from a whole-workspace stream", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    const res = B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(res.left).toEqual([]);
    expect(liveIds(B.db, "projects")).toEqual(["p1"]);
    expect(liveIds(B.db, "board_columns")).toEqual(["c-p1"]);
    expect(liveIds(B.db, "task_cards")).toEqual(["k-p1"]);
    expect(liveIds(B.db, "notes")).toEqual(["n1"]);
    expect(liveIds(B.db, "people")).toEqual([]);
    expect(liveIds(B.db, "user_style")).toEqual([]);
    // Only the image a note in scope embeds, so the other project's images aren't downloaded.
    expect(liveIds(B.db, "attachments")).toEqual(["att-1"]);
    // Nothing outside the scope is forwarded back out either.
    const back = B.engine.exportOplog({ scope: P1 });
    expect(ids(back, "notes")).toEqual(["n1"]);
    expect(ids(back, "projects")).toEqual(["p1"]);
  });

  it("drops a note that moved to a project outside the scope, without sending a delete", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    B.db.exec("CREATE TABLE note_extra (note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE, v TEXT)");
    B.db.prepare("INSERT INTO note_extra (note_id, v) VALUES ('n1', 'x')").run();

    A.clock.advance(10);
    A.engine.put("notes", { id: "n1", project_id: "p2" });
    const res = B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });

    expect(res.left.map((l) => [l.entity, l.entity_id, l.row.project_id])).toEqual([["notes", "n1", "p1"]]);
    expect(res.applied.some((a) => a.entity_id === "n1")).toBe(false);
    expect(allIds(B.db, "notes")).toEqual([]);
    expect(B.db.prepare("SELECT COUNT(*) c FROM note_extra").get()).toEqual({ c: 0 });
    expect(B.db.prepare("SELECT COUNT(*) c FROM sync_pending").get()).toEqual({ c: 0 });
    expect(ids(B.engine.exportOplog(), "notes")).toEqual([]);

    // A hears nothing that would delete its note.
    A.engine.applyRemote(B.engine.exportOplog());
    expect(liveIds(A.db, "notes")).toEqual(["n1", "n2"]);
  });

  it("keeps a moved note while this device has an unpublished change to it", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    B.db.prepare("INSERT INTO sync_pending (entity, entity_id, op) VALUES ('notes', 'n1', 'put')").run();

    A.clock.advance(10);
    A.engine.put("notes", { id: "n1", project_id: "p2" });
    const res = B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(res.left).toEqual([]);
    expect(liveIds(B.db, "notes")).toEqual(["n1"]);
  });

  it("an older put from outside the scope doesn't drop a row", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    const old = A.engine.exportOplog().filter((e) => e.entity === "notes" && e.entity_id === "n2");
    // n2 moves into p1, and B (scoped to p1) receives it.
    A.clock.advance(10);
    A.engine.put("notes", { id: "n2", project_id: "p1" });
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(liveIds(B.db, "notes")).toEqual(["n1", "n2"]);
    // A stale copy from before the move still says p2.
    const res = B.engine.applyRemote(old, { scope: P1 });
    expect(res.left).toEqual([]);
    expect(liveIds(B.db, "notes")).toEqual(["n1", "n2"]);
  });

  it("takes an image embedded by a note that arrives in the same batch", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    A.clock.advance(10);
    A.engine.put("notes", { id: "n1", content: "now with ![[secret.png]]" });
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(liveIds(B.db, "attachments")).toEqual(["att-1", "att-2"]);
  });

  it("picks up a note that moved into the scope", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(liveIds(B.db, "notes")).toEqual(["n1"]);
    A.clock.advance(10);
    A.engine.put("notes", { id: "n2", project_id: "p1" });
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(liveIds(B.db, "notes")).toEqual(["n1", "n2"]);
  });

  it("keeps a delete for a row it never had as a shell it doesn't publish", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    A.clock.advance(10);
    A.engine.remove("notes", "n2");
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(liveIds(B.db, "notes")).toEqual(["n1"]);
    expect(ids(B.engine.exportOplog({ scope: P1 }), "notes")).toEqual(["n1"]);
  });

  it("applies a delete for a note in scope", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    A.clock.advance(10);
    A.engine.remove("notes", "n1");
    const res = B.engine.applyRemote(A.engine.exportOplog(), { scope: P1 });
    expect(res.applied).toContainEqual({ entity: "notes", entity_id: "n1", op: "delete" });
    expect(liveIds(B.db, "notes")).toEqual([]);
  });

  it("prunes a whole-workspace device down to one project without sending deletes", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog());
    expect(liveIds(B.db, "projects")).toEqual(["p1", "p2"]);

    const outside = B.engine.rowsOutsideScope(P1).map((r) => `${r.entity}/${r.entity_id}`).sort();
    expect(outside).toEqual([
      "board_columns/c-p2", "notes/n2", "people/pe1", "projects/p2", "task_cards/k-p2", "user_style/style",
    ]);
    const res = B.engine.pruneToScope(P1);
    expect(res.dropped.map((d) => `${d.entity}/${d.entity_id}`).sort()).toEqual(outside);
    expect(res.dropped.find((d) => d.entity === "projects")?.row.name).toBe("p2");
    expect(res.pending).toBe(0);
    expect(res.removed).toBe(6); // p2, its column, card and note, the person, the style
    expect(allIds(B.db, "projects")).toEqual(["p1"]);
    expect(allIds(B.db, "notes")).toEqual(["n1"]);
    expect(allIds(B.db, "task_cards")).toEqual(["k-p1"]);
    expect(allIds(B.db, "board_columns")).toEqual(["c-p1"]);
    expect(allIds(B.db, "people")).toEqual([]);
    expect(allIds(B.db, "user_style")).toEqual([]);
    expect(B.db.prepare("SELECT COUNT(*) c FROM sync_pending").get()).toEqual({ c: 0 });

    A.engine.applyRemote(B.engine.exportOplog());
    expect(liveIds(A.db, "projects")).toEqual(["p1", "p2"]);
    expect(liveIds(A.db, "notes")).toEqual(["n1", "n2"]);
    expect(liveIds(A.db, "people")).toEqual(["pe1"]);
  });

  it("leaves rows with unstaged changes when pruning", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog());
    B.db.prepare("INSERT INTO sync_pending (entity, entity_id, op) VALUES ('notes', 'n2', 'put')").run();
    const res = B.engine.pruneToScope(P1);
    expect(res.pending).toBe(1);
    expect(allIds(B.db, "notes")).toEqual(["n1", "n2"]);
  });

  it("a later whole-workspace sync on a pruned device brings everything back", () => {
    const A = makeDevice("A", 1_000_000);
    const B = makeDevice("B", 1_000_000);
    seedTwoProjects(A.engine);
    B.engine.applyRemote(A.engine.exportOplog());
    B.engine.pruneToScope(P1);
    B.engine.applyRemote(A.engine.exportOplog());
    expect(liveIds(B.db, "projects")).toEqual(["p1", "p2"]);
    expect(liveIds(B.db, "notes")).toEqual(["n1", "n2"]);
  });
});
