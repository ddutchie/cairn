/**
 * Persona checks that need no model (README.md in this folder maps all 20
 * tasks of the Persona test plan). Each `describe` is one task: it seeds the
 * persona's workspace, drives the same tool surface the chat and MCP clients
 * use, and asserts the plan's pass condition on what the AI would be handed.
 * If these fail, no model can pass the task, so they run in every `npm test`.
 *
 * The answers themselves (does the model rank, cite, summarise well?) are
 * graded in persona.live.test.ts, opt-in with CAIRN_LIVE_TESTS=1.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import matter from "gray-matter";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as q from "../db/queries";
import { makeDb } from "../test-support/db";
import { executeTool as runMcp } from "../mcp/tools";
import { executeTool as runChatTool } from "../agent/tools/cairn-executor";
import { CAIRN_FRONTMATTER_KEYS } from "../host-shared/notes-io";
import { syncNotesFromDisk } from "../notes-files";
import type { LLMConfig } from "../lib/llm";
import type { ChatRequest } from "../lib/chat-prompt";
import { guessPersona } from "../../shared/people/inventory";
import { foldName } from "../../shared/people/parse";
import { sameMembers } from "../../shared/persona-evals/graders";
import {
  DANA_NOTES, DANA_PEOPLE, LEO, LEO_EXPECTED_BLOCKED, LEO_EXPECTED_DUE, MAYA, MAYA_CARDS, MAYA_OTHER, PERSONA_TODAY,
  DANA_TOPIC_NOTE_IDS, PRIYA_VAULT, SAM, SAM_EXPECTED_OVERDUE, dayOffset, seedLeo, seedMaya, seedSam, writeVault,
} from "./personas";

type Card = { id: string; title: string; priority?: string; dueDate?: string; blockedByIds?: string[]; error?: string };

const llm: LLMConfig = { baseUrl: "http://localhost", model: "persona-check", apiKey: "" };

/** Both tool surfaces an assistant can read the board through: chat (⌘/) and MCP (Claude Desktop, cairn-mcp). */
function surfaces(db: Database.Database, ws: string, projectId: string) {
  const req: ChatRequest = { message: "", threadId: "persona", workspaceId: ws, projectId };
  return {
    chat: async (name: string, args: Record<string, unknown>) => runChatTool(db, req, os.tmpdir(), llm, name, args, () => undefined) as Promise<unknown>,
    mcp: async (name: string, args: Record<string, unknown>) => runMcp(db, os.tmpdir(), name, args) as unknown,
  };
}

const ids = (cards: unknown) => (cards as Card[]).map((c) => c.id);

let db: Database.Database;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(PERSONA_TODAY);
  db = makeDb();
});
afterEach(() => {
  db.close();
  vi.useRealTimers();
});

// ── Maya ────────────────────────────────────────────────────────────────────

describe("M1 Maya: 'I have 2 hours tonight, what should I work on?'", () => {
  it("the ready list the assistant reads holds every urgent and high card that can start, and nothing blocked or done", async () => {
    seedMaya(db);
    for (const [surface, run] of Object.entries(surfaces(db, MAYA.ws, MAYA.project))) {
      // Default limit, as a model would call it.
      const ready = await run("search_tasks", { query: "", filter: "ready", projectId: MAYA.project }) as Card[];
      expect(Array.isArray(ready), surface).toBe(true);
      const got = ids(ready);
      expect(got, `${surface}: blocked by an open card`).not.toContain("m-rate");
      expect(got, `${surface}: already done`).not.toContain("m-done1");
      const mustSee = MAYA_CARDS.filter((c) => c.column !== "done" && !c.blockedBy && (c.priority === "urgent" || c.priority === "high")).map((c) => c.id);
      expect(got, `${surface}: ranking needs every top card in view`).toEqual(expect.arrayContaining(mustSee));
      // Ranking by priority and due date needs both on each card.
      for (const c of ready) {
        expect(c.priority, `${surface} ${c.id}`).toBeTruthy();
        const seeded = MAYA_CARDS.find((s) => s.id === c.id)!;
        if (seeded.due !== undefined) expect(c.dueDate, `${surface} ${c.id}`).toBeTruthy();
      }
    }
  });
});

describe("M4 Maya: three bugs from Claude Desktop over MCP become cards", () => {
  it("creates exactly 3 cards in the project she named, in its backlog, and leaves her other project alone", async () => {
    seedMaya(db);
    const { mcp } = surfaces(db, MAYA.ws, MAYA.project);
    const otherBefore = q.getCards(db, { projectId: MAYA_OTHER.project }).length;
    const bugs = ["Avatar upload fails over 5 MB", "Timezone shown as UTC in digest", "Search ignores archived filter"];
    for (const title of bugs) {
      const res = await mcp("create_task", { projectId: MAYA.project, title, priority: "high" }) as Card;
      expect(res.error, title).toBeUndefined();
    }
    const cards = q.getCards(db, { projectId: MAYA.project });
    const created = cards.filter((c) => bugs.includes(c.title));
    expect(created.map((c) => c.title).sort()).toEqual([...bugs].sort());
    expect(new Set(created.map((c) => c.columnId))).toEqual(new Set([`${MAYA.project}-backlog`]));
    expect(cards).toHaveLength(MAYA_CARDS.length + bugs.length);
    expect(q.getCards(db, { projectId: MAYA_OTHER.project })).toHaveLength(otherBefore);
  });
});

// ── Sam ─────────────────────────────────────────────────────────────────────

describe("S4 Sam: 'what slipped this week?'", () => {
  it("the overdue list the assistant reads matches the Calendar's overdue tray card for card", async () => {
    seedSam(db);
    for (const [surface, run] of Object.entries(surfaces(db, SAM.ws, SAM.project))) {
      const overdue = await run("search_tasks", { query: "", filter: "overdue", projectId: SAM.project, limit: 50 });
      // SAM_EXPECTED_OVERDUE is the tray's rule applied by hand (past due, not done, not archived);
      // src/components/calendar/persona-overdue.test.ts checks the tray itself against the same list.
      expect(sameMembers(ids(overdue), SAM_EXPECTED_OVERDUE), surface).toEqual({ missing: [], extra: [] });
    }
  });

  // Known gap, kept visible: search_tasks returns 10 cards unless the model asks for more, so a
  // board with more than 10 overdue cards gets a short answer. `it.fails` passes while the gap
  // exists; when it's fixed this test turns red, and it should become a plain `it`.
  it.fails("still matches card for card when more than 10 cards are overdue and the model leaves the default limit", async () => {
    seedSam(db);
    for (let i = 0; i < 8; i++) {
      q.createCard(db, {
        id: `s-late-${i}`, columnId: `${SAM.project}-todo`, projectId: SAM.project, workspaceId: SAM.ws,
        title: `Late follow-up ${i + 1}`, dueDate: dayOffset(-(i + 2)), order: 10 + i,
      });
    }
    const { chat } = surfaces(db, SAM.ws, SAM.project);
    const overdue = await chat("search_tasks", { query: "", filter: "overdue", projectId: SAM.project });
    expect(ids(overdue)).toHaveLength(SAM_EXPECTED_OVERDUE.length + 8);
  });
});

// ── Leo ─────────────────────────────────────────────────────────────────────

describe("L4 Leo: 'what client work is due this week, and what's blocked?'", () => {
  it("the due list matches the board, and the blocked piece is identifiable with its blocker", async () => {
    seedLeo(db);
    for (const [surface, run] of Object.entries(surfaces(db, LEO.ws, LEO.project))) {
      const due = await run("search_tasks", { query: "", filter: "due", dueWithinDays: 7, projectId: LEO.project, limit: 50 });
      expect(sameMembers(ids(due), LEO_EXPECTED_DUE), surface).toEqual({ missing: [], extra: [] });
      const ready = ids(await run("search_tasks", { query: "", filter: "ready", projectId: LEO.project, limit: 50 }));
      const blocked = LEO_EXPECTED_DUE.filter((id) => !ready.includes(id));
      expect(blocked, surface).toEqual(LEO_EXPECTED_BLOCKED);
      const item = await run("get_item", { id: "l-brightline" }) as Card;
      expect(item.blockedByIds, surface).toEqual(["l-brief"]);
    }
  });
});

// ── Priya ───────────────────────────────────────────────────────────────────

describe("P1 Priya: point a new workspace at her vault", () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "persona-priya-")); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const listFiles = (dir: string, base = dir): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const abs = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(abs, base) : [path.relative(base, abs).split(path.sep).join("/")];
  });

  it("imports every note, and the vault diff shows only Cairn's own frontmatter keys and import config", () => {
    q.createWorkspace(db, { id: "ws-priya", name: "Priya" });
    writeVault(root);
    const before = new Map(listFiles(root).map((f) => [f, fs.readFileSync(path.join(root, f), "utf-8")]));

    syncNotesFromDisk(db, root, "ws-priya");

    // Every note is in Cairn.
    const titles = (db.prepare("SELECT title FROM notes WHERE deleted_at IS NULL").all() as { title: string }[]).map((r) => r.title);
    const expected = PRIYA_VAULT.map((f) => path.basename(f.rel, ".md"));
    expect(titles.sort()).toEqual([...expected].sort());

    // Nothing new in the vault except Cairn's import config.
    const after = listFiles(root);
    const added = after.filter((f) => !before.has(f));
    expect(added.filter((f) => !f.startsWith(".cairn")), "unexpected new files").toEqual([]);
    expect([...before.keys()].filter((f) => !after.includes(f)), "files removed").toEqual([]);

    // Obsidian's settings are untouched.
    expect(fs.readFileSync(path.join(root, ".obsidian/app.json"), "utf-8")).toBe(before.get(".obsidian/app.json"));

    for (const f of PRIYA_VAULT) {
      const was = matter(before.get(f.rel)!);
      const now = matter(fs.readFileSync(path.join(root, f.rel), "utf-8"));
      // Body (embeds, wikilinks, callouts, checkboxes) is the same text.
      expect(now.content.trim(), f.rel).toBe(was.content.trim());
      // Her frontmatter keys keep their values; anything added is one of Cairn's own keys.
      for (const [key, value] of Object.entries(was.data)) expect(now.data[key], `${f.rel}: ${key}`).toEqual(value);
      const addedKeys = Object.keys(now.data).filter((k) => !(k in was.data));
      expect(addedKeys.filter((k) => !CAIRN_FRONTMATTER_KEYS.has(k)), `${f.rel}: non-Cairn keys added`).toEqual([]);
    }
  });
});

// ── Dana ────────────────────────────────────────────────────────────────────

describe("D3 Dana: import people from her notes", () => {
  const guesses = DANA_NOTES.map((n) => ({ note: n, guess: guessPersona(n) }));
  const topics = DANA_NOTES.filter((n) => DANA_TOPIC_NOTE_IDS.includes(n.id));

  it("finds at least 9 of her 10 people", () => {
    const found = new Set(guesses.filter((g) => g.guess && g.guess.confidence !== "low").map((g) => foldName(g.guess!.name)));
    expect(DANA_PEOPLE.filter((p) => found.has(p)).length).toBeGreaterThanOrEqual(9);
  });

  it("offers a person with two notes once (both notes resolve to the same name, so they merge)", () => {
    const ana = guesses.filter((g) => g.note.id === "d-ana" || g.note.id === "d-ana-2").map((g) => g.guess && foldName(g.guess.name));
    expect(ana).toEqual(["ana ruiz", "ana ruiz"]);
    // Every name offered is one of her people: the duplicate adds no second entry, and nothing else sneaks in.
    // (How many of the 10 are found is the 9-of-10 check above, so one weak guess doesn't fail this one too.)
    const names = guesses.filter((g) => g.guess && g.guess.confidence !== "low").map((g) => foldName(g.guess!.name));
    expect([...new Set(names)].filter((n) => !DANA_PEOPLE.includes(n))).toEqual([]);
  });

  it("never proposes a meeting or topic note as a person with medium or high confidence", () => {
    for (const n of topics) {
      const g = guessPersona(n);
      // "Q1 Planning" sits in her People folder, so it may come back as a low-confidence guess for her to reject.
      expect(g === null || g.confidence === "low", `${n.title}: ${JSON.stringify(g)}`).toBe(true);
    }
  });
});
