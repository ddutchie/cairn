/** search_sessions / read_session: look up earlier chats and coding sessions in the same workspace. */
import { stat } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { defineTool, type AgentTool } from "../tool-types";
import { listSessions, readSession, SESSION_FILE } from "../session/log";
import { deriveTitle } from "../session/history";
import type { SessionRecord } from "../session/format";
import { clampMiddle, fail, ok } from "./schema";

export interface SessionToolDeps {
  /** Directory holding one folder per session log. */
  root: string;
  /** The running session: never searched, the model already has it. */
  currentSession: string;
  /** Sessions of this workspace; anything else stays invisible. */
  workspaceSessionIds: () => Set<string>;
  /** Meaning-based lookup; null when embeddings are off or fail. Keyword search always works. */
  semantic?: (query: string, limit: number) => Promise<{ hits: Array<{ sessionId: string; idx: number; score: number }>; remaining: number } | null>;
}

const MAX_SCANNED = 400;
const SNIPPET = 160;
const READ_CHARS = 12_000;

/** One matching message in a search result; `ranges` are [start, end) offsets into `text` to highlight. */
export interface SessionHit { index: number; /** Position among the replayed transcript messages. */ message: number; role: "user" | "assistant"; text: string; ranges: Array<[number, number]> }

export interface SessionMatch {
  id: string;
  kind: "chat" | "coding";
  title: string;
  /** Epoch ms: the session's last message (meaning matches) or last write (word matches). */
  time: number;
  hits: SessionHit[];
  /** Further matching messages not listed in `hits`. */
  more: number;
  /** Cosine similarity of the best meaning match; absent for pure word matches. */
  similarity?: number;
}

interface Turn { index: number; message: number; role: "user" | "assistant"; text: string; time: number }

/**
 * The human-readable turns of a session: what was asked and what the assistant said.
 * `message` is the turn's position among the messages the transcript replay shows
 * (`replayFromRecords`): every assistant step of one turn shares a bubble, and a bubble holding
 * only tool calls still counts. Keep the bubble rules here in step with that function.
 */
export function turnsOf(records: readonly SessionRecord[]): Turn[] {
  const out: Turn[] = [];
  let messages = 0;
  let bubbleOpen = false;
  const openBubble = () => { if (!bubbleOpen) { bubbleOpen = true; messages++; } };
  for (const { event, time } of records) {
    if (event.type === "turn/start") bubbleOpen = false;
    else if (event.type === "user/message") {
      bubbleOpen = false;
      if (event.synthetic) continue;
      const message = messages++;
      if (!event.blocked) out.push({ index: out.length, message, role: "user", text: event.content, time });
    } else if (event.type === "assistant/message") {
      openBubble();
      const text = event.message.content.filter((c) => c.type === "text").map((c) => (c as { text: string }).text).join("").trim();
      if (text) out.push({ index: out.length, message: messages - 1, role: "assistant", text, time });
    } else if (event.type === "tool/call") openBubble();
  }
  return out;
}

/**
 * Index of `term` (already lowercase) in `text` ignoring case, counted in `text`'s own units.
 * Lowercasing the whole text would shift offsets after characters that change length (İ → i̇).
 */
function foldedIndexOf(text: string, term: string, from = 0): number {
  for (let i = from; i + term.length <= text.length; i++) {
    if (text.slice(i, i + term.length).toLowerCase() === term) return i;
  }
  return -1;
}

function snippet(text: string, terms: string[]): string {
  const at = Math.min(...terms.map((t) => foldedIndexOf(text, t)).filter((i) => i >= 0));
  const start = Math.max(0, (Number.isFinite(at) ? at : 0) - 50);
  const slice = text.slice(start, start + SNIPPET).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${slice}${start + SNIPPET < text.length ? "…" : ""}`;
}

/** [start, end) ranges of every search term inside `text` (offsets into `text` itself), overlaps merged. */
export function highlightRanges(text: string, terms: string[]): Array<[number, number]> {
  const found: Array<[number, number]> = [];
  for (const t of terms) {
    if (!t) continue;
    for (let i = foldedIndexOf(text, t); i >= 0 && found.length < 40; i = foldedIndexOf(text, t, i + t.length)) found.push([i, i + t.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of found) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

const kindOf = (id: string): "chat" | "coding" => (id.startsWith("chat-") ? "chat" : "coding");
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export const queryTerms = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean);

export type SessionSearchDeps = Pick<SessionToolDeps, "root" | "workspaceSessionIds" | "semantic"> & { currentSession?: string };

/** Looks up earlier sessions: by meaning first (when `semantic` is wired), then by words. Newest keyword matches first. */
export async function findSessions(
  deps: SessionSearchDeps,
  query: string,
  opts: { limit?: number; sinceDays?: number } = {},
): Promise<{ matches: SessionMatch[]; remaining: number; semantic: boolean }> {
  const terms = queryTerms(query);
  if (!terms.length) return { matches: [], remaining: 0, semantic: false };
  const allowed = deps.workspaceSessionIds();
  const cutoff = opts.sinceDays ? Date.now() - opts.sinceDays * 86_400_000 : 0;
  const candidates: Array<{ id: string; mtime: number }> = [];
  for (const id of await listSessions(deps.root)) {
    if (id === deps.currentSession || !allowed.has(id)) continue;
    try {
      const mtime = (await stat(path.join(deps.root, id, SESSION_FILE))).mtimeMs;
      if (mtime >= cutoff) candidates.push({ id, mtime });
    } catch { /* no log */ }
  }
  candidates.sort((x, y) => y.mtime - x.mtime);
  const limit = Math.min(20, Math.max(1, Math.floor(opts.limit ?? 8)));
  const toHit = (t: Turn): SessionHit => { const text = snippet(t.text, terms); return { index: t.index, message: t.message, role: t.role, text, ranges: highlightRanges(text, terms) }; };
  const matches: SessionMatch[] = [];
  const byId = new Map<string, SessionMatch>();
  // Meaning first: it finds the session even when the words differ.
  const sem = deps.semantic && !opts.sinceDays ? await deps.semantic(query, limit).catch(() => null) : null;
  for (const h of sem?.hits ?? []) {
    if (h.sessionId === deps.currentSession || !allowed.has(h.sessionId)) continue;
    const log = await readSession(deps.root, h.sessionId).catch(() => undefined);
    if (!log) continue;
    const turns = turnsOf(log.records);
    const at = turns.find((t) => t.index === h.idx);
    const reply = turns.find((t) => t.index === h.idx + 1 && t.role === "assistant");
    if (!at) continue;
    let match = byId.get(h.sessionId);
    if (!match) {
      match = { id: h.sessionId, kind: kindOf(h.sessionId), title: deriveTitle(log.records) ?? h.sessionId, time: turns[turns.length - 1]?.time ?? log.header.createdAt, hits: [], more: 0, similarity: h.score };
      byId.set(h.sessionId, match);
      matches.push(match);
    }
    match.similarity = Math.max(match.similarity ?? 0, h.score);
    for (const t of reply ? [at, reply] : [at]) if (!match.hits.some((x) => x.index === t.index)) match.hits.push(toHit(t));
  }
  for (const { id, mtime } of candidates.slice(0, MAX_SCANNED)) {
    if (matches.length >= limit) break;
    if (byId.has(id)) continue;
    const log = await readSession(deps.root, id).catch(() => undefined);
    if (!log || log.header.parentId) continue; // subagent children are part of their parent's story
    const turns = turnsOf(log.records);
    const hits = turns.filter((t) => { const l = t.text.toLowerCase(); return terms.every((w) => l.includes(w)); });
    if (!hits.length) continue;
    matches.push({ id, kind: kindOf(id), title: deriveTitle(log.records) ?? id, time: mtime, hits: hits.slice(0, 3).map(toHit), more: Math.max(0, hits.length - 3) });
  }
  // "semantic" means meaning search contributed a result, not merely that it ran.
  return { matches, remaining: sem?.remaining ?? 0, semantic: matches.some((m) => m.similarity !== undefined) };
}

export function sessionTools(deps: SessionToolDeps): AgentTool[] {
  return [
    defineTool({
      name: "search_sessions",
      description: "Search your earlier chats and coding sessions in this workspace by meaning (when embeddings are on) and by words (all words must appear). Returns matching sessions with the matching messages; read one in full with read_session. Use it to recall what was decided or done before.",
      parameters: Type.Object({
        query: Type.String({ description: "Words to look for, e.g. \"export format decision\"." }),
        limit: Type.Optional(Type.Number({ description: "Maximum sessions to return (default 8)." })),
        sinceDays: Type.Optional(Type.Number({ description: "Only sessions updated in the last N days." })),
      }),
      risk: () => ({ class: "READ" }),
      concurrency: "parallel",
      async execute(a) {
        const terms = queryTerms(a.query);
        if (!terms.length) return fail("Give at least one search word.");
        const { matches, remaining, semantic } = await findSessions(deps, a.query, { limit: a.limit, sinceDays: a.sinceDays });
        const found = matches.map((m) => [
          `${m.id} — ${m.kind}, ${day(m.time)} — ${m.title}${m.similarity !== undefined ? ` (similarity ${m.similarity.toFixed(2)})` : ""}`,
          ...m.hits.map((h) => `  #${h.index} ${h.role}: ${h.text}`),
          m.more ? `  (+${m.more} more matching messages)` : "",
        ].filter(Boolean).join("\n"));
        const note = remaining ? `\n\n(Meaning search is still indexing ${remaining} older exchanges; ask again later for fuller results.)` : "";
        if (!found.length) return ok(`No earlier session in this workspace matches: ${terms.join(" ")}.${note}`);
        return ok(`${found.length} session${found.length === 1 ? "" : "s"}${semantic ? " (best meaning matches first, then keyword matches)" : ", newest first"}:\n\n${found.join("\n\n")}\n\nRead one with read_session {id, from: <message #>}.${note}`);
      },
    }),
    defineTool({
      name: "read_session",
      description: "Read the messages of an earlier session found with search_sessions.",
      parameters: Type.Object({
        id: Type.String({ description: "Session id from search_sessions." }),
        from: Type.Optional(Type.Number({ description: "First message number to read (default 0)." })),
        limit: Type.Optional(Type.Number({ description: "How many messages (default 20)." })),
      }),
      risk: () => ({ class: "READ" }),
      concurrency: "parallel",
      async execute(a) {
        if (a.id === deps.currentSession) return fail("That is the current session; you already have it.");
        if (!deps.workspaceSessionIds().has(a.id)) return fail(`No session ${a.id} in this workspace.`);
        let log;
        try { log = await readSession(deps.root, a.id); } catch { return fail(`Invalid session id: ${a.id}`); }
        if (!log) return fail(`No session ${a.id} in this workspace.`);
        const turns = turnsOf(log.records);
        const from = Math.max(0, Math.floor(a.from ?? 0));
        const slice = turns.slice(from, from + Math.min(50, Math.max(1, Math.floor(a.limit ?? 20))));
        if (!slice.length) return ok(`Session ${a.id} has ${turns.length} messages; none from #${from}.`);
        const body = slice.map((t) => `#${t.index} ${t.role} (${day(t.time)}):\n${t.text}`).join("\n\n");
        const more = from + slice.length < turns.length ? `\n\n[${turns.length - from - slice.length} more; continue with from: ${from + slice.length}]` : "";
        return ok(`${deriveTitle(log.records) ?? a.id} — ${kindOf(a.id)}, ${turns.length} messages\n\n${clampMiddle(body, READ_CHARS)}${more}`);
      },
    }),
  ];
}
