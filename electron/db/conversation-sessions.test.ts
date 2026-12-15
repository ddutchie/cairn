import { describe, expect, it } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { applySchema } from "./schema";
import { createProject, createWorkspace, listConversationSessions, listSessionIdsForWorkspace, mergeProject, upsertSessionProfile } from "./workspace-queries";
import { createCodingSession } from "./sessions-queries";

describe("listConversationSessions", () => {
  function seed() {
    const db = new BetterSqlite3(":memory:");
    applySchema(db);
    createWorkspace(db, { id: "w1", name: "One" });
    createWorkspace(db, { id: "w2", name: "Two" });
    createProject(db, { id: "p1", workspaceId: "w1", name: "A" });
    createProject(db, { id: "p2", workspaceId: "w1", name: "B" });
    createProject(db, { id: "p3", workspaceId: "w2", name: "C" });
    return db;
  }
  const thread = (db: BetterSqlite3.Database, id: string, ws: string, project: string | null) =>
    db.prepare("INSERT INTO chat_threads (id, workspace_id, project_id, created_at, updated_at) VALUES (?, ?, ?, 'now', 'now')").run(id, ws, project);
  const coding = (db: BetterSqlite3.Database, id: string, projectId: string, role?: "automation-dev") =>
    createCodingSession(db, { id, projectId, taskTitle: id, cwd: "/w", mode: "execute", spawnedAt: "now", role });

  it("includes chats and coding sessions that have no profile yet (forks, older sessions)", () => {
    const db = seed();
    thread(db, "t1", "w1", "p1");
    thread(db, "t2", "w1", null);
    thread(db, "elsewhere", "w2", null);
    coding(db, "c1", "p2");
    coding(db, "c-other", "p3");
    const ids = listConversationSessions(db, "w1").map((s) => s.sessionId).sort();
    expect(ids).toEqual(["c1", "chat-t1", "chat-t2"]);
  });

  it("scopes to a project, keeps the profile's project, and drops automation sessions", () => {
    const db = seed();
    thread(db, "t1", "w1", "p1");
    coding(db, "c1", "p1");
    coding(db, "auto", "p1", "automation-dev");
    upsertSessionProfile(db, { sessionId: "chat-t1", profile: "chat", workspaceId: "w1", projectId: "p1" });
    upsertSessionProfile(db, { sessionId: "auto", profile: "automation-dev", workspaceId: "w1", projectId: "p1" });
    expect(listConversationSessions(db, "w1", "p1").map((s) => s.sessionId).sort()).toEqual(["c1", "chat-t1"]);
    expect(listConversationSessions(db, "w1", "p2")).toEqual([]);
    expect(listConversationSessions(db, "w1").filter((s) => s.sessionId === "chat-t1")).toEqual([{ sessionId: "chat-t1", projectId: "p1" }]);
  });

  it("the agent's session allowlist also covers sessions without a profile, and keeps automation sessions", () => {
    const db = seed();
    thread(db, "t1", "w1", "p1");
    upsertSessionProfile(db, { sessionId: "auto", profile: "automation-dev", workspaceId: "w1", projectId: "p1" });
    expect(listSessionIdsForWorkspace(db, "w1").sort()).toEqual(["auto", "chat-t1"]);
  });

  it("merging a project moves its session profiles, so search never names the deleted project", () => {
    const db = seed();
    thread(db, "t1", "w1", "p1");
    upsertSessionProfile(db, { sessionId: "chat-t1", profile: "chat", workspaceId: "w1", projectId: "p1" });
    mergeProject(db, "p1", "p2");
    expect(listConversationSessions(db, "w1")).toEqual([{ sessionId: "chat-t1", projectId: "p2" }]);
    expect(listConversationSessions(db, "w1", "p1")).toEqual([]);
  });

  it("merging across workspaces moves chat threads and profiles to the target workspace too", () => {
    const db = seed();
    thread(db, "t1", "w1", "p1");
    upsertSessionProfile(db, { sessionId: "chat-t1", profile: "chat", workspaceId: "w1", projectId: "p1" });
    thread(db, "t2", "w1", "p1"); // no profile yet
    mergeProject(db, "p1", "p3");
    expect(listConversationSessions(db, "w1")).toEqual([]);
    expect(listConversationSessions(db, "w2").map((s) => [s.sessionId, s.projectId]).sort()).toEqual([["chat-t1", "p3"], ["chat-t2", "p3"]]);
  });
});
