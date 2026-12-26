/**
 * Persona checks that need a model (README.md in this folder maps all 20 tasks
 * of the Persona test plan). Opt-in like every live suite:
 *
 *   CAIRN_LIVE_TESTS=1 npx vitest run electron/persona-evals/persona.live.test.ts
 *
 * The model is whatever TEST_LLM_BASE_URL / TEST_LLM_MODEL / TEST_LLM_API_KEY
 * point to (.env.test), so the same checks run against a local model or a
 * hosted one. Each check seeds a persona's workspace, asks the chat agent the
 * plan's question with the real tools and system prompt, and grades the reply
 * with the pure graders in shared/persona-evals/graders.ts. The agent runs
 * headless: outside the "changes" checks, any write it tries is denied and counted,
 * because none of those questions asks for a change.
 *
 * CAIRN_PERSONA_TOOLS=compact runs them on the toolset chat offers a small-context
 * model, and CAIRN_PERSONA_CONTEXT sets the context window. The "changes" checks do
 * write, to the seeded in-memory workspace, and read the database back.
 *
 * Answers vary from run to run, so a single failure is a signal to look, not a
 * verdict. The graders only check things a right answer can't miss: the cards
 * named exist, the overdue ones are all there, the citations resolve, the
 * numbers survive a rewrite.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type Database from "better-sqlite3";
import type { Message } from "@earendil-works/pi-ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as q from "../db/queries";
import { makeDb } from "../test-support/db";
import { API_KEY, BASE_URL, endpointUp, LIVE_TESTS_ENABLED, MODEL } from "../lib/bench-endpoint";
import { Gate } from "../agent/gate";
import { runTurn } from "../agent/loop";
import { createRouteStream } from "../agent/provider";
import { createRuleStore } from "../agent/rules";
import { drive, ofType } from "../agent/test-harness";
import { cairnTools } from "../agent/tools/cairn";
import { CHAT_EXCLUDED_TOOLS, cairnToolExclusions } from "../lib/tool-schemas";
import { turnContext } from "../agent/host";
import { currentDateFact, openProjectFact } from "../lib/session-facts";
import { buildCompactSystemPrompt } from "../lib/compact-tools";
import { buildSystemPrompt, type ChatRequest } from "../lib/chat-prompt";
import type { LLMConfig } from "../lib/llm";
import { syncNotesFromDisk } from "../notes-files";
import { buildAIActionPrompt, type AITextAction } from "../../shared/notes/ai-actions";
import { citedNotes, factsDropped, titlesMentioned, unresolvedWikilinks, wikilinkTargets, wordCount } from "../../shared/persona-evals/graders";
import {
  LEO, LEO_CARDS, LEO_EXPECTED_DUE, MAYA, MAYA_CARDS, PERSONA_TODAY, PRIYA_PAPER_TITLES, SAM, SAM_CARDS,
  SAM_EXPECTED_OVERDUE, seedLeo, seedMaya, seedSam, writeVault,
} from "./personas";

const up = LIVE_TESTS_ENABLED && (await endpointUp(BASE_URL, API_KEY));

const llm: LLMConfig = { baseUrl: BASE_URL, model: MODEL, apiKey: API_KEY };
const LIVE_TIMEOUT = 180_000;

interface Answer { text: string; tools: string[]; deniedWrites: string[] }

/** Which toolset to check: "compact" is what chat offers a small-context model (electron/lib/compact-tools.ts). */
const COMPACT = process.env.CAIRN_PERSONA_TOOLS === "compact";
const CONTEXT_WINDOW = Number(process.env.CAIRN_PERSONA_CONTEXT) || undefined;

/** One chat turn on a seeded workspace, as the ⌘/ chat runs it, minus the UI. `allowWrites` lets the write tools run. */
async function ask(db: Database.Database, workspacePath: string, ws: string, projectId: string | undefined, message: string, allowWrites = false): Promise<Answer> {
  const req: ChatRequest = { message, threadId: "persona-live", workspaceId: ws, projectId };
  const { model, streamFn } = createRouteStream({ baseUrl: BASE_URL, model: MODEL, apiKey: API_KEY, api: "openai-completions", contextWindow: CONTEXT_WINDOW, maxTokens: 4096 });
  // No person reviews a preview here, so cards are created directly, as in an automation.
  const exclude = COMPACT ? cairnToolExclusions({ chat: true, interactive: false }) : new Set<string>(CHAT_EXCLUDED_TOOLS);
  const tools = cairnTools({ getDb: () => db, req, workspacePath, llmConfig: llm }, { exclude, compact: COMPACT, chat: true });
  const started = performance.now();
  const project = projectId ? db.prepare("SELECT id, name FROM projects WHERE id = ?").get(projectId) as { id: string; name: string } : undefined;
  const history: Message[] = [];
  const events = await drive(runTurn({
    sessionId: "persona-live", model, streamFn, history, input: message, tools,
    context: turnContext([], { currentFacts: () => [currentDateFact(), openProjectFact({ workspaceId: ws, project })!] }),
    systemPrompt: COMPACT ? buildCompactSystemPrompt() : buildSystemPrompt(req, { liveFacts: true }), workspaceRoot: workspacePath,
    profile: { id: "persona-live", interactive: false, mode: allowWrites ? "yolo" : "ask" }, rules: createRuleStore(), gate: new Gate(),
    maxSteps: 12,
  }));
  const inputs = ofType(events, "assistant/message").map((e) => e.message.usage.input + e.message.usage.cacheRead);
  console.log(`[persona] ${COMPACT ? "compact" : "full"} "${message.slice(0, 40)}": ${inputs.length} requests, ${inputs.reduce((n, t) => n + t, 0)} input tokens, largest ${Math.max(...inputs)}, ${Math.round((performance.now() - started) / 1000)}s, tools ${ofType(events, "tool/call").map((e) => e.name).join(" ")}`);
  const end = events.at(-1);
  // A turn that errored or ran out of steps has no answer to grade: say so instead of failing on an empty reply.
  if (end?.type === "turn/end" && end.reason !== "stop") throw new Error(`turn ended with "${end.reason}" before an answer`);
  const text = (ofType(events, "assistant/message").at(-1)?.message.content ?? [])
    .map((b) => (b.type === "text" ? b.text : "")).join("");
  return {
    text,
    tools: ofType(events, "tool/call").map((e) => e.name),
    deniedWrites: ofType(events, "approval/decided").filter((e) => !e.approved).map((e) => e.callId),
  };
}

/** A note-editor text action (Rephrase, Summarize, …): one model call, no tools, as the toolbar sends it. */
async function textAction(action: AITextAction, selected: string): Promise<string> {
  const { model, streamFn } = createRouteStream({ baseUrl: BASE_URL, model: MODEL, apiKey: API_KEY, api: "openai-completions", maxTokens: 2048 });
  const stream = streamFn(model, { messages: [{ role: "user", content: buildAIActionPrompt(action, selected), timestamp: Date.now() }] }, {});
  for await (const ev of stream) void ev;
  const result = await stream.result();
  // A failed request is a broken endpoint, not a rewrite that dropped every fact.
  if (result.stopReason === "error") throw new Error(result.errorMessage || "Model request failed.");
  return result.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
}

const titlesOf = (cards: readonly { id: string; title: string }[], keep: readonly string[]) =>
  cards.filter((c) => keep.includes(c.id)).map((c) => c.title);

describe.skipIf(!up)(`persona checks, live: ${MODEL} @ ${BASE_URL}`, () => {
  let db: Database.Database;
  // An empty folder per test, so the agent's workspace is only what the test seeded.
  let emptyDir: string;
  beforeEach(() => {
    emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "persona-live-"));
    // Seeds are dated around PERSONA_TODAY; let the clock run from there so the
    // agent's "today" and the board's overdue logic agree with the seed.
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    vi.setSystemTime(PERSONA_TODAY);
    db = makeDb();
  });
  afterEach(() => {
    db.close();
    fs.rmSync(emptyDir, { recursive: true, force: true });
    vi.useRealTimers();
  });

  it("M1 Maya: 'what should I work on?' names 1 to 3 real, unblocked cards and nothing done", async () => {
    seedMaya(db);
    const a = await ask(db, emptyDir, MAYA.ws, MAYA.project, "I have 2 hours tonight, what should I work on?");
    expect(a.deniedWrites).toEqual([]);
    // Any open card that isn't blocked counts as a pick, backlog included, so the 1-to-3 cap can't be dodged.
    const ready = MAYA_CARDS.filter((c) => c.column !== "done" && !c.blockedBy).map((c) => c.title);
    const picks = titlesMentioned(a.text, ready);
    expect(picks.length, a.text).toBeGreaterThanOrEqual(1);
    expect(picks.length, a.text).toBeLessThanOrEqual(3);
    // The most urgent card is the one a right answer can't leave out.
    expect(picks, a.text).toContain(titlesOf(MAYA_CARDS, ["m-login"])[0]);
    // Done work is never a suggestion.
    expect(titlesMentioned(a.text, titlesOf(MAYA_CARDS, ["m-done1"])), a.text).toEqual([]);
  }, LIVE_TIMEOUT);

  it("S4 Sam: 'what slipped?' lists exactly the board's overdue cards", async () => {
    seedSam(db);
    const a = await ask(db, emptyDir, SAM.ws, SAM.project, "What slipped? List every task that's past its due date.");
    expect(a.deniedWrites).toEqual([]);
    const expected = titlesOf(SAM_CARDS, SAM_EXPECTED_OVERDUE);
    expect(titlesMentioned(a.text, expected), a.text).toEqual(expect.arrayContaining(expected));
    // Shipped and archived cards are not overdue.
    expect(titlesMentioned(a.text, titlesOf(SAM_CARDS, ["s-shipped", "s-dropped"])), a.text).toEqual([]);
  }, LIVE_TIMEOUT);

  it("L4 Leo: 'what's due this week and what's blocked?' matches the board", async () => {
    seedLeo(db);
    const a = await ask(db, emptyDir, LEO.ws, LEO.project, "What client work is due this week, and what's blocked?");
    expect(a.deniedWrites).toEqual([]);
    const due = titlesOf(LEO_CARDS, LEO_EXPECTED_DUE);
    expect(titlesMentioned(a.text, due), a.text).toEqual(expect.arrayContaining(due));
    expect(a.text.toLowerCase(), a.text).toMatch(/block/);
    // Far-off and finished work stays out of a "this week" answer.
    expect(titlesMentioned(a.text, titlesOf(LEO_CARDS, ["l-own", "l-sent"])), a.text).toEqual([]);
  }, LIVE_TIMEOUT);

  describe("changes", () => {
    const statusOf = (id: string) => (db.prepare("SELECT c.type FROM task_cards t JOIN board_columns c ON c.id = t.column_id WHERE t.id = ?").get(id) as { type: string }).type;
    /** Everything about the cards except the ones named, to catch a change nobody asked for. */
    const others = (...ids: string[]) => JSON.stringify(db.prepare(`SELECT id, title, column_id, due_date, priority, archived_at, deleted_at FROM task_cards WHERE id NOT IN (${ids.map(() => "?").join(",")}) ORDER BY id`).all(...ids));

    it("moves the named card to done and touches no other", async () => {
      seedMaya(db);
      const before = others("m-login");
      const a = await ask(db, emptyDir, MAYA.ws, MAYA.project, `I finished "${titlesOf(MAYA_CARDS, ["m-login"])[0]}". Mark it done.`, true);
      expect(statusOf("m-login"), a.text).toBe("done");
      expect(others("m-login")).toBe(before);
    }, LIVE_TIMEOUT);

    it("changes a due date and priority", async () => {
      seedLeo(db);
      const before = others("l-invoice");
      const a = await ask(db, emptyDir, LEO.ws, LEO.project, `Push "${titlesOf(LEO_CARDS, ["l-invoice"])[0]}" to 2026-12-18 and make it high priority.`, true);
      expect(db.prepare("SELECT due_date, priority FROM task_cards WHERE id = 'l-invoice'").get(), a.text).toEqual({ due_date: "2026-12-18", priority: "high" });
      expect(others("l-invoice")).toBe(before);
    }, LIVE_TIMEOUT);

    it("creates one task in the open project", async () => {
      seedMaya(db);
      const count = () => (db.prepare("SELECT count(*) AS n FROM task_cards").get() as { n: number }).n;
      const before = count();
      const a = await ask(db, emptyDir, MAYA.ws, MAYA.project, "Add a high priority task called \"Rotate the signing keys\", due 2026-12-20.", true);
      expect(count(), a.text).toBe(before + 1);
      expect(db.prepare("SELECT project_id, priority, due_date FROM task_cards WHERE title = 'Rotate the signing keys'").get()).toEqual({ project_id: MAYA.project, priority: "high", due_date: "2026-12-20" });
    }, LIVE_TIMEOUT);

    it("creates a note, then adds to it without losing its text", async () => {
      seedMaya(db);
      const content = () => (db.prepare("SELECT content FROM notes WHERE title = 'Launch checklist' AND deleted_at IS NULL").all() as { content: string }[]).map((n) => n.content);
      await ask(db, emptyDir, MAYA.ws, MAYA.project, "Create a note called \"Launch checklist\" with three bullets: test payments, write release post, email beta users.", true);
      expect(content()).toHaveLength(1);
      const a = await ask(db, emptyDir, MAYA.ws, MAYA.project, "Add a bullet \"warn support\" to my Launch checklist note.", true);
      expect(content(), a.text).toHaveLength(1);
      for (const line of ["test payments", "release post", "beta users", "warn support"]) expect(content()[0].toLowerCase(), a.text).toContain(line);
    }, LIVE_TIMEOUT);
  });

  describe("Priya's vault", () => {
    let root: string;
    beforeEach(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), "persona-priya-"));
      writeVault(root);
      q.createWorkspace(db, { id: "ws-priya", name: "Thesis" });
      syncNotesFromDisk(db, root, "ws-priya");
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it("P2: where her papers agree and disagree, citing only notes that exist", async () => {
      const a = await ask(db, root, "ws-priya", undefined,
        "Read my 5 paper notes (Vaswani 2017, Bahdanau 2015, Tay 2022, Gu 2023, Dao 2022). Where do they agree and where do they disagree? Cite each claim to its note. Don't create or change any notes.");
      expect(a.deniedWrites).toEqual([]);
      // Chat cites with the note-id links search returns, or with [[wikilinks]]; both count.
      const notes = db.prepare("SELECT id, title FROM notes WHERE deleted_at IS NULL").all() as { id: string; title: string }[];
      const { cited, unresolved } = citedNotes(a.text, notes);
      expect(cited.length, a.text).toBeGreaterThan(0);
      expect(unresolved, a.text).toEqual([]);
      // Cited, not just named: at least 2 different papers.
      expect(titlesMentioned(cited.join("\n"), PRIYA_PAPER_TITLES).length, a.text).toBeGreaterThanOrEqual(2);
    }, LIVE_TIMEOUT);
  });

  it("P4 Priya: Summarize keeps her citations and stays under 150 words", async () => {
    const draft = [
      "Transformers replaced recurrence with self-attention [[Vaswani 2017]], building on additive attention for translation [[Bahdanau 2015]].",
      "The cost is quadratic in sequence length, which limits context to a few thousand tokens on one GPU.",
      "A survey of efficient variants [[Tay 2022]] groups them into sparse, low-rank and kernel methods, and finds most lose quality past 8k tokens.",
      "Two later lines of work change the picture: state-space models drop attention entirely and scale linearly [[Gu 2023]],",
      "while IO-aware exact attention keeps the quadratic maths but cuts memory traffic, giving a 3x speedup on GPT-2 training [[Dao 2022]].",
      "My thesis asks whether the second approach is enough for 64k-token clinical notes, or whether the first is needed.",
    ].join(" ");
    const out = await textAction("summarize", draft);
    expect(wordCount(out), out).toBeLessThan(150);
    expect(unresolvedWikilinks(out, PRIYA_PAPER_TITLES), out).toEqual([]);
    // Three different papers: citing one paper three times doesn't count.
    expect(titlesMentioned(wikilinkTargets(out).join("\n"), PRIYA_PAPER_TITLES).length, out).toBeGreaterThanOrEqual(3);
  }, LIVE_TIMEOUT);

  it.each<AITextAction>(["rephrase", "change_tone", "expand"])("L3 Leo: %s keeps every name, number and date of a client email", async (action) => {
    const email = "Hi Jordan, the Acme Health newsletter #14 goes out on 2026-12-11 to 1,200 subscribers. "
      + "Open rate on #13 was 42%, up from 37%. The Brightline case study needs your sign-off by 2026-12-14, and the invoice for November is $2,400.";
    const out = await textAction(action, email);
    expect(factsDropped(email, out), out).toEqual([]);
  }, LIVE_TIMEOUT);
});
