/**
 * The phone's note-to-tasks: one AI call that writes nothing, a no-ai note never
 * sent, and a create that leaves no half-made list behind.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const q = vi.hoisted(() => ({
  getNote: vi.fn(), listProjects: vi.fn(), listColumns: vi.fn(), listCards: vi.fn(),
  createTask: vi.fn(), updateTask: vi.fn(), linkNoteToTask: vi.fn(), deleteCard: vi.fn(),
}));
const hidden = vi.hoisted(() => ({ agent: vi.fn((): Set<string> => new Set()), noAi: vi.fn((): Set<string> => new Set()) }));
vi.mock("@/db/queries", () => q);
vi.mock("@/db/people", () => ({ peopleDb: () => ({}) }));
vi.mock("@cairn/shared/people/queries", () => ({ agentHiddenNoteIds: hidden.agent }));
vi.mock("@cairn/shared/agent/ai-privacy", () => ({ aiExcludedNoteIds: hidden.noAi }));

const { createKeptTasks, noteIsHiddenFromAi, phoneToday, proposeTasksFromNote } = await import("./task-preview");

const NOW = new Date(2026, 11, 11, 9, 0);
const reply = JSON.stringify({ tasks: [{ title: "Order seeds", priority: "high" }] });

beforeEach(() => {
  vi.clearAllMocks();
  hidden.agent.mockReturnValue(new Set());
  hidden.noAi.mockReturnValue(new Set());
  q.getNote.mockReturnValue({ id: "n1", title: "Spring plan", content: "- order seeds", project_id: "p" });
  q.listProjects.mockReturnValue([{ id: "p", name: "Garden" }]);
  q.listColumns.mockReturnValue([{ id: "back", name: "Backlog", type: "backlog" }]);
  q.listCards.mockReturnValue([{ title: "Water the beds" }]);
});

describe("proposeTasksFromNote", () => {
  it("asks once, with today's date and the board's titles, and writes nothing", async () => {
    const ask = vi.fn(async () => reply);
    const res = await proposeTasksFromNote("n1", ask, NOW);
    expect(ask).toHaveBeenCalledTimes(1);
    const prompt = String((ask.mock.calls[0] as unknown[])[0]);
    expect(prompt).toContain(phoneToday(NOW));
    expect(prompt).toContain("Water the beds");
    expect(res).toMatchObject({ projectId: "p", projectName: "Garden", drafts: [{ title: "Order seeds", priority: "high" }] });
    expect(q.createTask).not.toHaveBeenCalled();
  });

  it("never sends a note kept away from AI", async () => {
    hidden.agent.mockReturnValue(new Set(["n1"]));
    const ask = vi.fn(async () => reply);
    await expect(proposeTasksFromNote("n1", ask, NOW)).rejects.toThrow(/kept away from AI/);
    expect(ask).not.toHaveBeenCalled();
  });

  it("says so for an empty note and for a reply that isn't a task list", async () => {
    q.getNote.mockReturnValueOnce({ id: "n1", title: "Blank", content: "   ", project_id: "p" });
    await expect(proposeTasksFromNote("n1", async () => reply, NOW)).rejects.toThrow(/nothing in this note/);
    await expect(proposeTasksFromNote("n1", async () => "Sure! Here you go.", NOW)).rejects.toThrow(/wasn't a task list/);
  });
});

describe("noteIsHiddenFromAi", () => {
  it("still checks no-ai tags when the People table is missing", () => {
    hidden.agent.mockImplementation(() => { throw new Error("no such table: people"); });
    hidden.noAi.mockReturnValue(new Set(["n1"]));
    expect(noteIsHiddenFromAi("n1")).toBe(true);
    expect(noteIsHiddenFromAi("n2")).toBe(false);
  });

  it("counts any other failure as hidden", () => {
    hidden.agent.mockImplementation(() => { throw new Error("database is locked"); });
    expect(noteIsHiddenFromAi("n1")).toBe(true);
  });
});

describe("createKeptTasks", () => {
  it("creates each draft with its due date and note link", () => {
    q.createTask.mockReturnValueOnce("c1").mockReturnValueOnce("c2");
    const ids = createKeptTasks({ projectId: "p", linkNoteId: "n1" }, [{ title: "A", dueDate: "2999-01-02" }, { title: "B" }]);
    expect(ids).toEqual(["c1", "c2"]);
    expect(q.updateTask).toHaveBeenCalledTimes(1);
    expect(q.linkNoteToTask).toHaveBeenCalledWith("n1", "c2");
  });

  it("removes what it made when a write fails", () => {
    q.createTask.mockReturnValueOnce("c1");
    q.linkNoteToTask.mockImplementationOnce(() => { throw new Error("locked"); });
    expect(() => createKeptTasks({ projectId: "p", linkNoteId: "n1" }, [{ title: "A" }])).toThrow("locked");
    expect(q.deleteCard).toHaveBeenCalledWith("c1");
  });

  it("refuses a project with no columns", () => {
    q.listColumns.mockReturnValue([]);
    expect(() => createKeptTasks({ projectId: "p" }, [{ title: "A" }])).toThrow(/no board columns/);
  });
});
