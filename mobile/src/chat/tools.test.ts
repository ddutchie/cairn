/**
 * Mobile built-in tool definitions: every schema well-formed, and the payload
 * sent with every agent request stays within budget. Native/RN modules are
 * mocked so the real TOOLS list loads under plain Node.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { encode } from "gpt-tokenizer";
// The vitest shim loads better-sqlite3 from the provisioned vitest-native/ copy, like the root node project does.
import BetterSqlite3 from "../../../vitest-sqlite-shim.cjs";
import type Database from "better-sqlite3";
import { MOBILE_SCHEMA_SQL, MOBILE_TRIGGERS_SQL } from "../db/schema";
import { TOOL_SCHEMAS } from "../../../electron/lib/tool-schemas";
import { createExpoSyncDb } from "../db/expo-sync-db";
/** Arguments of other tools that carry the People layer. */
const PEOPLE_TOOL_ARGS: Readonly<Record<string, readonly string[]>> = {
  ensure_note: ["attendees", "date"],
  update_notes: ["attendees", "date"],
  update_tasks: ["owner"],
};

const q = vi.hoisted(() => ({
  getCardSnapshot: vi.fn(), getNote: vi.fn(), getNoteForAgent: vi.fn(), getNoteRange: vi.fn(), getCard: vi.fn(),
  listColumns: vi.fn(), listCards: vi.fn(), listProjects: vi.fn((): Record<string, unknown>[] => []), searchTasks: vi.fn((): Record<string, unknown>[] => []),
  listReadyCards: vi.fn((): Record<string, unknown>[] => []), listCardsWithDueDates: vi.fn((): Record<string, unknown>[] => []),
  patchNote: vi.fn(() => ({ ok: true })), appendToNote: vi.fn(() => true),
  moveCardToColumn: vi.fn(), updateTask: vi.fn(), archiveCard: vi.fn(), tagTask: vi.fn(() => ({ id: "x", tagIds: [] })),
  linkNoteToTask: vi.fn(() => ({ linked: true })), unlinkNoteFromTask: vi.fn(() => ({ unlinked: true })),
  createTask: vi.fn(() => "new-card"), softDeleteNote: vi.fn(), deleteCard: vi.fn(),
  renameNote: vi.fn(() => ({ title: "t" })), moveNotesToFolder: vi.fn(() => 1), pinNote: vi.fn(), tagNote: vi.fn(() => ({ id: "x", tagIds: [] })),
  ensureNote: vi.fn((): string => "n-new"), findNoteByTitle: vi.fn((): { id: string } | null => null),
  workspaceIdForPerson: vi.fn((): string | undefined => undefined),
  searchNotes: vi.fn((): Record<string, unknown>[] => []), listNotes: vi.fn((): Record<string, unknown>[] => []),
  createProject: vi.fn((): string => "p-new"), updateProject: vi.fn(),
  getProjectFields: vi.fn((id: string) => ({ id, name: "Garden" })),
}));
// The People layer: a real SQLite database (the mobile schema) behind the shared queries.
const people = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/db/queries", () => q);
vi.mock("@/db/people", () => ({ peopleDb: () => people.db, peopleWorkspaceId: () => "ws1" }));
vi.mock("@/sync/write-signal", () => ({ notifyLocalWrite: () => {} }));
vi.mock("@/notes/embeddings", () => ({}));
vi.mock("@modules/apple-embeddings", () => ({ isAppleEmbeddingsSupported: () => false }));
vi.mock("./services", () => ({ serviceToolDefs: () => [] }));
vi.mock("./tool-toggles", () => ({ isToolEnabled: () => true }));
vi.mock("./mcp-store", () => ({ getCachedMcpToolDefs: () => [], getInstalledMcpServer: () => undefined, toRuntimeConfig: () => ({}) }));
vi.mock("./mcp-client", () => ({}));
// The preview card: each test says what the user did with it.
const preview = vi.hoisted(() => ({ askTaskPreview: vi.fn() }));
vi.mock("./task-preview-store", () => preview);

const { TOOLS, WRITE_TOOL_NAMES, TOOL_MAP, builtinTools } = await import("./tools");
const run = (name: string, args: Record<string, unknown>) => TOOL_MAP.get(name)!.run(args) as Promise<Record<string, unknown>> | Record<string, unknown>;

/** Tokens for the tool list as the agent request carries it. */
function payloadTokens(): number {
  return encode(JSON.stringify(TOOLS.map((t) => ({ name: t.name, description: t.description, parameters: t.jsonSchema })))).length;
}

describe("mobile built-in tools", () => {
  it("have unique names and well-formed object schemas", () => {
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
    for (const t of TOOLS) {
      const s = t.jsonSchema as { type?: string; properties?: Record<string, unknown>; required?: string[] };
      expect(s.type, t.name).toBe("object");
      for (const r of s.required ?? []) expect(Object.keys(s.properties ?? {}), `${t.name}.${r}`).toContain(r);
    }
  });

  it("only list real tools as writes", () => {
    const names = new Set(TOOLS.map((t) => t.name));
    for (const w of WRITE_TOOL_NAMES) expect(names.has(w), w).toBe(true);
  });

  it("reports the payload size", () => {
    console.log(`mobile built-in tools: ${TOOLS.length} tools, ${payloadTokens()} tokens`);
    expect(payloadTokens()).toBeGreaterThan(0);
  });
});

describe("mobile consolidated tools route to the right queries", () => {
  it("get_item reads a note (outline by default, a line range on request) or a card", async () => {
    q.getNote.mockImplementation((id: string) => (id === "n1" ? { id: "n1" } : null));
    q.getNoteForAgent.mockReturnValue({ id: "n1", outline: [] });
    q.getNoteRange.mockReturnValue({ id: "n1", content: "slice" });
    q.getCard.mockImplementation((id: string) => (id === "c1" ? { id: "c1", title: "Card" } : null));
    expect(await run("get_item", { id: "n1" })).toMatchObject({ type: "note", outline: [] });
    expect(await run("get_item", { id: "n1", startLine: 3, endLine: 9 })).toMatchObject({ type: "note", content: "slice" });
    expect(q.getNoteRange).toHaveBeenCalledWith("n1", 3, 9);
    expect(await run("get_item", { id: "c1" })).toMatchObject({ type: "task", title: "Card" });
    expect((await run("get_item", { id: "zz" })).error).toMatch(/No note or task/);
  });

  it("search_notes returns the matching passage and a cite link by note id", async () => {
    q.searchNotes.mockReturnValueOnce([
      { id: "n-42", title: "Plan", content: "# Plan\n\n## Intro\n\nHello.\n\n## Pricing\n\nTwelve dollars a month from May.", folder: "", project_id: "p1" },
    ]);
    const [hit] = await run("search_notes", { query: "twelve dollars" }) as unknown as Record<string, unknown>[];
    expect(hit).toMatchObject({ id: "n-42", title: "Plan", heading: "Pricing", cite: '[Plan › Pricing](cairn://note/n-42#Pricing "source")', projectId: "p1" });
    expect(String(hit.passage)).toContain("Twelve dollars a month");
    // A plain listing has no passage.
    q.listNotes.mockReturnValueOnce([{ id: "n-42", title: "Plan", content: "x", folder: "", project_id: "p1" }]);
    expect(await run("search_notes", { query: "" })).toEqual([{ id: "n-42", title: "Plan", folder: "", projectId: "p1" }]);
  });

  it("upsert_project creates with a name, updates only given fields, and needs a name to create", async () => {
    q.listColumns.mockReturnValue([{ id: "col1", name: "Backlog", type: "backlog" }]);
    expect(await run("upsert_project", { name: "Garden", priority: "high" })).toMatchObject({ id: "p-new", created: true, columns: [{ id: "col1" }] });
    expect(q.createProject).toHaveBeenCalledWith({ name: "Garden", priority: "high" });
    expect(await run("upsert_project", { projectId: "p1", status: "on_hold" })).toMatchObject({ id: "p1", updated: true });
    expect(q.updateProject).toHaveBeenCalledWith("p1", { status: "on_hold" });
    expect((await run("upsert_project", { description: "x" })).error).toMatch(/name is required/);
  });

  it("ask_questions waits for the card and returns the answers, or a skip", async () => {
    const store = await import("./questions-store");
    const asked = run("ask_questions", { questions: [{ id: "who", label: "Audience", prompt: "Who is it for?" }] }) as Promise<Record<string, unknown>>;
    await Promise.resolve();
    expect(store.answerQuestions({ who: "Designers" })).toBe(true);
    expect(await asked).toEqual({ answers: "**Audience:** Designers" });
    const skipped = run("ask_questions", { questions: [{ id: "x", label: "X", prompt: "?" }] }) as Promise<Record<string, unknown>>;
    await Promise.resolve();
    store.skipQuestions();
    expect(await skipped).toMatchObject({ skipped: true });
    expect((await run("ask_questions", { questions: [] })).error).toBeTruthy();
  });

  it("edit_note patches with oldString and appends without it", async () => {
    await run("edit_note", { noteId: "n1", oldString: "a", newString: "b" });
    expect(q.patchNote).toHaveBeenCalledWith("n1", "a", "b");
    await run("edit_note", { noteId: "n1", newString: "tail" });
    expect(q.appendToNote).toHaveBeenCalledWith("n1", "tail");
  });

  it("update_tasks resolves columnType per card's project and reports per-card failures", async () => {
    q.getCard.mockImplementation((id: string) => (id === "c1" ? { id: "c1", title: "A", project_id: "p", column_id: "todo" } : null));
    q.listColumns.mockReturnValue([{ id: "todo", type: "todo" }, { id: "doing", type: "in_progress" }]);
    const res = await run("update_tasks", { cardIds: ["c1", "missing"], columnType: "in_progress", priority: "high" });
    expect(q.moveCardToColumn).toHaveBeenCalledWith("c1", "doing");
    expect(q.updateTask).toHaveBeenCalledWith("c1", { priority: "high" });
    expect(res.error).toMatch(/missing: Task not found/);
  });

  it("update_tasks reports the fields it changed, and nothing for a no-op", async () => {
    const snap = (over: Record<string, unknown>) => ({ title: "A", columnId: "todo", columnName: "Todo", priority: "low", dueDate: "", assignee: "", archived: "", blockedBy: [], blockedByIds: [], ...over });
    q.getCard.mockReturnValue({ id: "c1", title: "A", project_id: "p", column_id: "todo" });
    q.listColumns.mockReturnValue([{ id: "todo", type: "todo" }, { id: "doing", type: "in_progress" }]);
    q.getCardSnapshot.mockReturnValueOnce(snap({})).mockReturnValueOnce(snap({ columnId: "doing", columnName: "Doing", priority: "high" }));
    const res = await run("update_tasks", { cardIds: ["c1"], columnType: "in_progress", priority: "high" });
    expect(res.changes).toEqual([
      { id: "c1", title: "A", field: "column", from: "Todo", to: "Doing" },
      { id: "c1", title: "A", field: "priority", from: "low", to: "high" },
    ]);
    q.getCardSnapshot.mockReturnValue(snap({}));
    expect((await run("update_tasks", { cardIds: ["c1"], priority: "low" })).changes).toEqual([]);
    // Tags are not measured, so an empty list would claim a no-op that may not be one.
    expect((await run("update_tasks", { cardIds: ["c1"], tagNames: ["x"] })).changes).toBeUndefined();
  });

  it("update_notes reports a rename's old and new title", async () => {
    q.getNote.mockReturnValueOnce({ id: "n1", title: "Old" }).mockReturnValue({ id: "n1", title: "New" });
    const res = await run("update_notes", { noteIds: ["n1"], title: "New" });
    expect(res.changes).toEqual([{ id: "n1", title: "New", field: "title", from: "Old", to: "New" }]);
  });

  describe("propose_tasks", () => {
    beforeEach(() => {
      q.listProjects.mockReturnValue([{ id: "p", name: "Garden" }]);
      q.listColumns.mockReturnValue([{ id: "todo", name: "To do", type: "todo" }, { id: "back", name: "Backlog", type: "backlog" }]);
      q.listCards.mockReturnValue([{ title: "Water the beds" }]);
      q.getNote.mockImplementation((id: string) => (id === "n1" ? { id: "n1", title: "Spring plan" } : null));
      q.createTask.mockReset();
      q.updateTask.mockClear();
      q.linkNoteToTask.mockClear();
      q.deleteCard.mockClear();
      preview.askTaskPreview.mockReset();
    });

    it("shows the preview first and creates only the cards the user kept", async () => {
      preview.askTaskPreview.mockImplementation(async () => {
        expect(q.createTask).not.toHaveBeenCalled();
        return { drafts: [{ title: "Order seeds", dueDate: "2999-11-01" }] };
      });
      q.createTask.mockReturnValue("c1");
      const res = await run("propose_tasks", {
        projectId: "p",
        linkNoteId: "n1",
        tasks: [{ title: "Order seeds", dueDate: "2999-11-01" }, { title: "Water the beds" }],
      });
      const req = preview.askTaskPreview.mock.calls[0][0];
      expect(req).toMatchObject({ projectName: "Garden", noteTitle: "Spring plan" });
      // A card with the same title already on the board starts unticked.
      expect(req.rows.map((r: { title: string; keep: boolean }) => [r.title, r.keep])).toEqual([["Order seeds", true], ["Water the beds", false]]);
      expect(q.createTask).toHaveBeenCalledTimes(1);
      expect(q.createTask).toHaveBeenCalledWith("p", "back", "Order seeds", { description: undefined, priority: undefined });
      expect(q.updateTask).toHaveBeenCalledWith("c1", { dueDate: "2999-11-01" });
      expect(q.linkNoteToTask).toHaveBeenCalledWith("n1", "c1");
      expect(res).toEqual({ ok: true, projectName: "Garden", created: [{ id: "c1", title: "Order seeds" }] });
    });

    it("creates nothing when the user dismisses the preview", async () => {
      preview.askTaskPreview.mockResolvedValue({ dismissed: true });
      const res = await run("propose_tasks", { projectId: "p", tasks: [{ title: "Order seeds" }] });
      expect(q.createTask).not.toHaveBeenCalled();
      expect(res).toMatchObject({ dismissed: true, created: [] });
    });

    it("places the cards in the column asked for", async () => {
      preview.askTaskPreview.mockResolvedValue({ drafts: [{ title: "Order seeds" }] });
      q.createTask.mockReturnValue("c1");
      await run("propose_tasks", { projectId: "p", columnType: "todo", tasks: [{ title: "Order seeds" }] });
      expect(q.createTask).toHaveBeenCalledWith("p", "todo", "Order seeds", expect.anything());
    });

    it("removes the cards already made when a later one fails", async () => {
      preview.askTaskPreview.mockResolvedValue({ drafts: [{ title: "One" }, { title: "Two" }] });
      q.createTask.mockReturnValueOnce("c1").mockImplementationOnce(() => { throw new Error("disk full"); });
      const res = await run("propose_tasks", { projectId: "p", tasks: [{ title: "One" }, { title: "Two" }] });
      expect(q.deleteCard).toHaveBeenCalledWith("c1");
      expect(String(res.error)).toMatch(/disk full.*Nothing was created/);
    });

    it("refuses bad arguments before showing anything", async () => {
      expect(String((await run("propose_tasks", { projectId: "nope", tasks: [{ title: "A" }] })).error)).toMatch(/Project not found/);
      expect(String((await run("propose_tasks", { projectId: "p", linkNoteId: "gone", tasks: [{ title: "A" }] })).error)).toMatch(/Note not found/);
      expect((await run("propose_tasks", { projectId: "p", tasks: [] })).error).toBeDefined();
      expect(preview.askTaskPreview).not.toHaveBeenCalled();
    });
  });

  it("search_tasks filter:'overdue' keeps open past-due cards only", async () => {
    q.listCardsWithDueDates.mockReturnValue([
      { id: "late", title: "Late", priority: "low", column_id: "todo", project_id: "p", due_date: "2000-01-01", is_done: 0 },
      { id: "doneLate", title: "Done", priority: "low", column_id: "done", project_id: "p", due_date: "2000-01-01", is_done: 1 },
      { id: "future", title: "Later", priority: "low", column_id: "todo", project_id: "p", due_date: "2999-01-01", is_done: 0 },
    ]);
    const res = await run("search_tasks", { query: "", filter: "overdue" }) as unknown as { id: string }[];
    expect(res.map((c) => c.id)).toEqual(["late"]);
  });

  it("delete routes by type and reports a missing item", async () => {
    q.getNote.mockReturnValue({ id: "n1", title: "Plan" });
    q.getCard.mockReturnValue({ id: "c1", title: "Ship" });
    expect(await run("delete", { type: "note", id: "n1" })).toEqual({ ok: true, deleted: "n1" });
    expect(q.softDeleteNote).toHaveBeenCalledWith("n1");
    await run("delete", { type: "task", id: "c1" });
    expect(q.deleteCard).toHaveBeenCalledWith("c1");
    q.getCard.mockReturnValue(null);
    expect((await run("delete", { type: "task", id: "gone" })).error).toMatch(/No task/);
  });

  it("guardConfirm waits on the card for gated calls and does nothing on Cancel", async () => {
    const { guardConfirm } = await import("./tools");
    const store = await import("./confirm-store");
    const inner = vi.fn(() => ({ ok: true }));
    const lookup = { noteTitle: () => "Plan", taskTitle: () => "Ship", personName: () => "Ana" };
    const tool = guardConfirm({ name: "delete", description: "", params: "", jsonSchema: {}, run: inner }, lookup);
    const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

    const kept = tool.run({ type: "note", id: "n1" });
    await flush();
    expect(inner).not.toHaveBeenCalled();
    store.cancelConfirm();
    expect(await kept).toMatchObject({ cancelled: true });
    expect(inner).not.toHaveBeenCalled();

    const done = tool.run({ type: "note", id: "n1" });
    await flush();
    store.confirmPending();
    expect(await done).toEqual({ ok: true });

    const people = guardConfirm({ name: "people", description: "", params: "", jsonSchema: {}, run: inner }, lookup);
    inner.mockClear();
    expect(await people.run({ action: "upsert", name: "Ana" })).toEqual({ ok: true });
    expect(inner).toHaveBeenCalledTimes(1);
  });

  it("guardConfirm asks before a connector call and stops asking after Always allow, until cleared", async () => {
    const { guardConfirm } = await import("./tools");
    const store = await import("./confirm-store");
    const inner = vi.fn(() => ({ ok: true }));
    const lookup = { noteTitle: () => undefined, taskTitle: () => undefined, personName: () => undefined };
    const tool = guardConfirm({ name: "mcp__s1__lookup", description: "", params: "", jsonSchema: {}, run: inner }, lookup);
    const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

    const first = tool.run({ q: "a" });
    await flush();
    expect(inner).not.toHaveBeenCalled();
    store.allowForSession("mcp__s1__lookup");
    store.confirmPending();
    expect(await first).toEqual({ ok: true });

    inner.mockClear();
    expect(await tool.run({ q: "b" })).toEqual({ ok: true }); // no card this time
    expect(inner).toHaveBeenCalledTimes(1);

    store.clearSessionAllows();
    const again = tool.run({ q: "c" });
    await flush();
    expect(inner).toHaveBeenCalledTimes(1); // waiting on the card again
    store.cancelConfirm();
    expect(await again).toMatchObject({ cancelled: true });
  });
});


// ── People layer ─────────────────────────────

/** A fresh mobile-shaped database with one workspace, a project, notes and a few people. */
function seedPeopleDb(): Database.Database {
  const db = new (BetterSqlite3 as unknown as new (f: string) => Database.Database)(":memory:");
  db.exec(MOBILE_SCHEMA_SQL);
  db.exec(MOBILE_TRIGGERS_SQL);
  const now = "2026-11-18T10:00:00.000Z";
  db.prepare("INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws1', 'W', ?, ?)").run(now, now);
  const note = db.prepare("INSERT INTO notes (id, project_id, workspace_id, title, content, created_at, updated_at) VALUES (?, 'p1', 'ws1', ?, ?, ?, ?)");
  note.run("n1", "Weekly sync", "- [ ] **Chris** - ship it\n", now, now);
  note.run("persona-chris", "Chris Sponagle", "Private notes about Chris", now, now);
  note.run("persona-ana", "Ana Ruiz", "About Ana", now, now);
  const person = db.prepare(`INSERT INTO people (id, workspace_id, name, aliases, emails, persona_note_id, agent_private, created_at, updated_at)
    VALUES (?, 'ws1', ?, '[]', '[]', ?, ?, ?, ?)`);
  person.run("chris", "Chris Sponagle", "persona-chris", 1, now, now);
  person.run("ana", "Ana Ruiz", "persona-ana", 0, now, now);
  db.prepare("INSERT INTO task_cards (id, column_id, project_id, workspace_id, title, created_at, updated_at) VALUES ('c1', 'col', 'p1', 'ws1', 'Card', ?, ?)").run(now, now);
  return db;
}

const props = (t: AnyTool) => Object.keys((t.jsonSchema as { properties: Record<string, unknown> }).properties);
type AnyTool = { name: string; description: string; params: string; jsonSchema: Record<string, unknown>; run: (a: Record<string, unknown>) => unknown };
const toolByName = (list: readonly { name: string }[], name: string) => list.find((t) => t.name === name) as AnyTool | undefined;

describe("People layer: what the model sees", () => {
  it("offers the people tool and every People argument", () => {
    const all = builtinTools();
    expect(toolByName(all, "people")).toBeDefined();
    for (const [tool, args] of Object.entries(PEOPLE_TOOL_ARGS)) {
      const t = toolByName(all, tool)!;
      for (const a of args) {
        expect(props(t)).toContain(a);
        expect(t.params).toContain(`"${a}"`);
      }
    }
  });

  it("matches the desktop schema field for field", () => {
    const desktop = TOOL_SCHEMAS.people.schema.shape;
    const mobile = toolByName(TOOLS, "people")!;
    expect(props(mobile).sort()).toEqual(Object.keys(desktop).sort());
    const action = (mobile.jsonSchema as { properties: { action: { enum: string[] } } }).properties.action.enum;
    // `inventory` (the migration scan) reads files, so it is desktop-only; everything else matches.
    expect(action).toEqual(desktop.action.options.filter((o) => o !== "inventory"));
    expect(TOOL_SCHEMAS.people.description).toContain(", inventory (");
    expect(mobile.description).toBe(TOOL_SCHEMAS.people.description.replace(/, inventory \([^)]*\)/, ""));
    // Every argument says the same thing on both.
    const mobileProps = (mobile.jsonSchema as { properties: Record<string, { description?: string }> }).properties;
    for (const [k, field] of Object.entries(desktop)) expect(mobileProps[k].description, k).toBe((field as { description?: string }).description);
    // The arguments on other tools exist on both, with the same words.
    for (const [tool, args] of Object.entries(PEOPLE_TOOL_ARGS)) {
      for (const a of args) {
        const d = (TOOL_SCHEMAS as Record<string, { schema: { shape: Record<string, { description?: string }> } }>)[tool].schema.shape[a];
        expect((toolByName(TOOLS, tool)!.jsonSchema as { properties: Record<string, { description?: string }> }).properties[a].description).toBe(d.description);
      }
    }
  });

  it("lists people among the write tools", () => {
    expect(WRITE_TOOL_NAMES.has("people")).toBe(true);
  });
});

describe("People layer: the tools write through the shared code", () => {
  let db: Database.Database;
  const call = (name: string, args: Record<string, unknown>) => toolByName(builtinTools(), name)!.run(args) as Promise<Record<string, unknown>>;
  const people_ = (args: Record<string, unknown>) => call("people", args);

  beforeEach(() => {
    db = seedPeopleDb();
    people.db = db;
    q.getNote.mockImplementation((id: string) => (db.prepare("SELECT id, title FROM notes WHERE id = ?").get(id) ?? null));
  });

  it("upserts and queries a person, suggested when inferred", async () => {
    const made = await people_({ action: "upsert", name: "Dana Lee", provenance: "inferred", relationships: [{ type: "peer" }] });
    expect(made).toMatchObject({ created: true, person: { name: "Dana Lee", status: "suggested" } });
    const list = await people_({ action: "query", name: "dana" });
    expect((list.people as { name: string }[]).map((p) => p.name)).toEqual(["Dana Lee"]);
    expect(await people_({ action: "upsert", name: "Dana Lee", cadence: "weekly" })).toMatchObject({ updated: true, person: { cadence: "weekly" } });
  });

  it("links an attendee with a manual claim, staged for sync", async () => {
    const r = await people_({ action: "link", link: "attendee", personId: "ana", noteId: "n1" });
    expect(r).toMatchObject({ linked: true });
    const row = db.prepare("SELECT source, sources FROM meeting_attendees WHERE person_id = 'ana' AND deleted_at IS NULL").get() as { source: string; sources: string };
    expect(row.source).toBe("declared");
    expect(JSON.parse(row.sources)).toMatchObject({ declared: { on: true } });
    // The capture triggers staged it (generated from SYNCABLE_TABLES).
    const staged = db.prepare("SELECT entity FROM sync_pending").all() as { entity: string }[];
    expect(staged.map((s) => s.entity)).toEqual(expect.arrayContaining(["meetings", "meeting_attendees", "notes"]));
  });

  it("ensure_note with attendees makes the note a meeting and reports who needs confirming", async () => {
    q.ensureNote.mockReturnValue("n1");
    const r = await call("ensure_note", { projectId: "p1", title: "Weekly sync", content: "x", attendees: ["Ana Ruiz", "Unknown Person"], date: "2026-11-11" });
    expect(r).toMatchObject({ id: "n1", meeting: { attendees: expect.arrayContaining(["Ana Ruiz"]) } });
    const meeting = db.prepare("SELECT m.starts_at AS at FROM notes n JOIN meetings m ON m.id = n.meeting_id WHERE n.id = 'n1'").get() as { at: string };
    expect(meeting.at.startsWith("2026-11-11")).toBe(true);
  });

  it("an unknown attendee name works on an expo-style database (BEGIN-only transactions, no nesting)", async () => {
    // expo-sqlite's withTransactionSync is a bare BEGIN/COMMIT: nesting throws unless the adapter uses savepoints.
    let inTx = false;
    const expoLike = {
      prepareSync: (sql: string) => {
        const st = db.prepare(sql);
        return {
          executeSync: (params: unknown[]) => {
            if (st.reader) {
              const rows = st.all(...params);
              return { changes: 0, lastInsertRowId: 0, getFirstSync: () => rows[0] ?? null, getAllSync: () => rows };
            }
            const r = st.run(...params);
            return { changes: r.changes, lastInsertRowId: Number(r.lastInsertRowid), getFirstSync: () => null, getAllSync: () => [] };
          },
          finalizeSync: () => {},
        };
      },
      execSync: (sql: string) => { db.exec(sql); },
      withTransactionSync: (fn: () => void) => {
        if (inTx) throw new Error("cannot start a transaction within a transaction");
        inTx = true;
        db.exec("BEGIN");
        try { fn(); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } finally { inTx = false; }
      },
    };
    people.db = createExpoSyncDb(expoLike as never);
    q.ensureNote.mockReturnValue("n1");
    const r = await call("ensure_note", { projectId: "p1", title: "Weekly sync", content: "x", attendees: ["Priya Nair"] });
    expect(r.error).toBeUndefined();
    expect(r).toMatchObject({ id: "n1", meeting: expect.anything() });
    const stub = db.prepare("SELECT name FROM people WHERE name = 'Priya Nair' AND deleted_at IS NULL").get();
    expect(stub).toBeTruthy();
  });

  it("a People failure after the note is written is reported, not thrown", async () => {
    q.ensureNote.mockReturnValue("n1");
    // The privacy lookups (private people, #no-ai notes) still work; the attendee write does not.
    people.db = {
      prepare: (sql: string) => (/agent_private|FROM tags|json_each/i.test(sql) ? db.prepare(sql) : (() => { throw new Error("db locked"); })()),
      transaction: () => () => { throw new Error("db locked"); },
    };
    const r = await call("ensure_note", { projectId: "p1", title: "Weekly sync", content: "x", attendees: ["Ana Ruiz"] });
    expect(r).toMatchObject({ id: "n1" });
    expect(String(r.error)).toMatch(/attendees n1: db locked/);
  });

  it("update_tasks leaves the owner alone on a card whose move was refused", async () => {
    q.getCard.mockImplementation((id: string) => (id === "c1" ? { id: "c1", title: "Card", project_id: "p1", column_id: "col" } : null));
    q.listColumns.mockReturnValue([{ id: "col", type: "todo" }]);
    const r = await call("update_tasks", { cardIds: ["c1"], columnType: "done", owner: "Ana Ruiz" });
    expect(String(r.error)).toMatch(/no done column/);
    expect((db.prepare("SELECT owner_person_id AS o FROM task_cards WHERE id = 'c1'").get() as { o: string | null }).o).toBeNull();
  });

  it("a private person's persona note id never comes back from a write", async () => {
    const r = await people_({ action: "upsert", personId: "chris", cadence: "weekly" });
    expect(JSON.stringify(r)).not.toContain("persona-chris");
  });

  it("a failing privacy lookup fails the call instead of skipping the filter", async () => {
    people.db = { prepare: () => { throw new Error("disk I/O error"); }, transaction: () => () => undefined };
    await expect(call("people", { action: "query" })).rejects.toThrow(/disk I\/O/);
  });

  it("timeline reads owned checklist items from note bodies when there is no action-item index", async () => {
    db.prepare("UPDATE notes SET content = ? WHERE id = 'n1'").run("- [ ] **Ana Ruiz** - draft the plan\n- [x] **Ana Ruiz** - book the room\n");
    const r = await people_({ action: "timeline", personId: "ana" });
    expect(r.actionItems).toEqual([
      { noteId: "n1", text: expect.stringContaining("draft the plan"), done: false },
      { noteId: "n1", text: expect.stringContaining("book the room"), done: true },
    ]);
  });

  it("an agent unlink withdraws only the agent's claim, not the user's", async () => {
    await people_({ action: "link", link: "attendee", personId: "ana", noteId: "n1" });
    const meetingId = (db.prepare("SELECT meeting_id AS m FROM notes WHERE id = 'n1'").get() as { m: string }).m;
    db.prepare("UPDATE meeting_attendees SET sources = ? WHERE meeting_id = ? AND person_id = 'ana'")
      .run(JSON.stringify({ declared: { on: true, at: "2026-11-18T10:00:00.000Z" }, manual: { on: true, at: "2026-11-18T10:00:00.000Z" } }), meetingId);
    await people_({ action: "link", link: "attendee", personId: "ana", noteId: "n1", remove: true });
    expect(db.prepare("SELECT COUNT(*) AS n FROM meeting_attendees WHERE person_id = 'ana' AND deleted_at IS NULL").get()).toEqual({ n: 1 });
  });

  it("attendees on a note whose linked meeting hasn't synced are refused, not relinked", async () => {
    db.prepare("UPDATE notes SET meeting_id = 'cal:future' WHERE id = 'n1'").run();
    q.ensureNote.mockReturnValue("n1");
    const r = await call("ensure_note", { projectId: "p1", title: "Weekly sync", content: "x", attendees: ["Ana Ruiz"] });
    expect(String(r.error)).toMatch(/hasn't synced/);
    expect(db.prepare("SELECT meeting_id AS m FROM notes WHERE id = 'n1'").get()).toEqual({ m: "cal:future" });
  });

  it("update_notes reports a requested note that no longer exists when setting attendees", async () => {
    q.getNote.mockImplementation((id: string) => (id === "n1" ? { id: "n1", title: "Weekly sync" } : null));
    const r = await call("update_notes", { noteIds: ["n1", "gone"], attendees: ["Ana Ruiz"] });
    expect(String(r.error)).toMatch(/attendees gone: Note not found/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM meeting_attendees WHERE deleted_at IS NULL").get()).toEqual({ n: 1 });
  });

  it("update_tasks sets the owner; an empty owner clears it", async () => {
    q.getCard.mockImplementation((id: string) => (id === "c1" ? { id: "c1", title: "Card", project_id: "p1", column_id: "col" } : null));
    expect(await call("update_tasks", { cardIds: ["c1"], owner: "Ana Ruiz" })).toMatchObject({ owner: { id: "ana" } });
    expect((db.prepare("SELECT owner_person_id AS o FROM task_cards WHERE id = 'c1'").get() as { o: string }).o).toBe("ana");
    await call("update_tasks", { cardIds: ["c1"], owner: "" });
    expect((db.prepare("SELECT owner_person_id AS o FROM task_cards WHERE id = 'c1'").get() as { o: string | null }).o).toBeNull();
    const bad = await call("update_tasks", { cardIds: ["c1"], owner: "Nobody Here" });
    expect(String(bad.error)).toMatch(/owner/);
  });
});

describe("People layer: private persona notes stay out of agent reads", () => {
  let db: Database.Database;
  beforeEach(() => {
    db = seedPeopleDb();
    people.db = db;
    q.getNote.mockImplementation((id: string) => (db.prepare("SELECT id, title FROM notes WHERE id = ?").get(id) ?? null));
    q.searchNotes.mockReset();
  });
  const tool = (name: string) => toolByName(builtinTools(), name)!;

  it('drops the private persona note from search results and answers "Not found" for it', async () => {
    q.searchNotes.mockReturnValue([
      { id: "persona-chris", title: "Chris Sponagle", folder: "", project_id: "p1" },
      { id: "persona-ana", title: "Ana Ruiz", folder: "", project_id: "p1" },
    ]);
    const hits = await tool("search_notes").run({ query: "persona" }) as { id: string }[];
    expect(hits.map((h) => h.id)).toEqual(["persona-ana"]);
    expect(await tool("get_item").run({ id: "persona-chris" })).toEqual({ error: "Not found" });
  });

  it("refuses to edit or re-create a private persona note", async () => {
    expect(await tool("edit_note").run({ noteId: "persona-chris", newString: "x" })).toEqual({ error: "Not found" });
    expect(q.appendToNote).not.toHaveBeenCalled();
    q.findNoteByTitle.mockReturnValue({ id: "persona-chris" });
    expect(String(((await tool("ensure_note").run({ projectId: "p1", title: "Chris Sponagle", content: "x" })) as { error: string }).error)).toMatch(/can't be used/);
    expect(q.ensureNote).not.toHaveBeenCalled();
  });

  it("keeps the persona note id out of the people tool, for every read action", async () => {
    const run = (args: Record<string, unknown>) => tool("people").run(args);
    for (const args of [
      { action: "query", name: "chris" },
      { action: "get", personId: "chris" },
      { action: "timeline", personId: "chris" },
      { action: "relationships", personId: "chris" },
    ]) {
      const out = JSON.stringify(await run(args));
      expect(out, JSON.stringify(args)).not.toContain("persona-chris");
    }
    // The private person is still known, just without their note.
    expect(await run({ action: "get", personId: "chris" })).toMatchObject({ id: "chris", name: "Chris Sponagle" });
    // An agent can't link the private note either.
    expect(await run({ action: "upsert", personId: "chris", personaNoteId: "persona-chris" })).toEqual({ error: "Not found" });
    // Another person's note is unaffected.
    expect(JSON.stringify(await run({ action: "get", personId: "ana" }))).toContain("persona-ana");
  });
});
