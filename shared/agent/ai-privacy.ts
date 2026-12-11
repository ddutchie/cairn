/**
 * What Cairn may send to an AI provider (docs/plans/ai-privacy.md).
 *
 * Two controls, shared by desktop and mobile:
 *
 * - **Never send to AI.** A note tagged `no-ai` is left out of everything a
 *   model reads: chat, the agent, text actions, automations, the Today brief,
 *   Quick Capture and the MCP server. The mark is a plain tag so it lives in
 *   the note's frontmatter, syncs with the note and survives a trip through
 *   Obsidian. It applies to every model, local ones included: the person asked
 *   for no AI, not for "no cloud".
 * - **Ask before sending to a provider.** The first request to a new cloud
 *   host asks once; the answer is remembered per host. Hosts on this machine or
 *   the local network are exempt, because nothing leaves the person's own
 *   machines.
 *
 * Pure (no Node, no Electron, no React Native), so main, the renderer and the
 * mobile app all decide the same way.
 */

import type { SyncDb } from "../sync/db-adapter";
import { classifyHost } from "../net/address";

/** The tag that marks a note "never send to AI". */
export const NO_AI_TAG = "no-ai";

/** True for the no-ai tag, however it is cased or written (`#No-AI`). */
export function isNoAiTagName(name: string | null | undefined): boolean {
  return (name ?? "").trim().replace(/^#/, "").toLowerCase() === NO_AI_TAG;
}

/** True when a note's tags include the no-ai tag. `tagName` looks a tag id up. */
export function isNoteAiExcluded(
  tagIds: readonly string[] | null | undefined,
  tagName: (id: string) => string | null | undefined,
): boolean {
  return (tagIds ?? []).some((id) => isNoAiTagName(tagName(id)));
}

/**
 * Ids of every note tagged no-ai. Cheap when nobody uses the tag: the tag
 * lookup comes back empty and the notes table is not scanned.
 */
export function aiExcludedNoteIds(db: SyncDb): Set<string> {
  const tagIds = (db.prepare("SELECT id, name FROM tags WHERE deleted_at IS NULL").all() as { id: string; name: string }[])
    .filter((t) => isNoAiTagName(t.name))
    .map((t) => t.id);
  if (tagIds.length === 0) return new Set();
  const marks = tagIds.map(() => "?").join(", ");
  const rows = db.prepare(`
    SELECT n.id AS id FROM notes n
    WHERE EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(n.tag_ids) THEN n.tag_ids ELSE '[]' END) j WHERE j.value IN (${marks}))
  `).all(...tagIds) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/**
 * What the app knows about no-ai notes, to judge a note's file on disk: the
 * ids of notes tagged no-ai and the ids of the no-ai tag itself (Cairn writes
 * `id:` and `tagIds:` into a note's frontmatter, not tag names).
 */
export interface NoAiIndex {
  noteIds: ReadonlySet<string>;
  tagIds: ReadonlySet<string>;
}

export const EMPTY_NO_AI_INDEX: NoAiIndex = { noteIds: new Set(), tagIds: new Set() };

/** The no-ai note and tag ids, for {@link markdownIsNoAi}. */
export function aiExcludedIndex(db: SyncDb): NoAiIndex {
  const tagIds = (db.prepare("SELECT id, name FROM tags WHERE deleted_at IS NULL").all() as { id: string; name: string }[])
    .filter((t) => isNoAiTagName(t.name))
    .map((t) => t.id);
  if (tagIds.length === 0) return EMPTY_NO_AI_INDEX;
  return { noteIds: aiExcludedNoteIds(db), tagIds: new Set(tagIds) };
}

/** The values of a frontmatter key: `key: a`, `key: [a, b]` or a `- a` list under it. */
function frontmatterValues(lines: string[], key: string): string[] {
  const out: string[] = [];
  const unquote = (t: string) => t.trim().replace(/^["']|["']$/g, "");
  const keyRe = new RegExp(`^${key}\\s*:\\s*(.*)$`, "i");
  for (let i = 0; i < lines.length; i++) {
    const m = keyRe.exec(lines[i]);
    if (!m) continue;
    if (m[1].trim()) out.push(...m[1].replace(/^\[|\]$/g, "").split(",").map(unquote).filter(Boolean));
    for (let j = i + 1; j < lines.length && /^\s*-\s*/.test(lines[j]); j++) out.push(unquote(lines[j].replace(/^\s*-\s*/, "")));
  }
  return out;
}

/**
 * True when a markdown file is a note the person marked no-ai, for text that
 * reaches a model as a file rather than as a note row (a `.md` path attached
 * to a chat, a file a coding session opens, a diff). Reads the frontmatter:
 * a `tags:` entry named no-ai (Obsidian style, no index needed), or with an
 * index, a Cairn `id:` of a no-ai note or a `tagIds:` entry of the no-ai tag.
 */
export function markdownIsNoAi(text: string, index: NoAiIndex = EMPTY_NO_AI_INDEX): boolean {
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return false;
  const lines = fm[1].split(/\r?\n/);
  if (frontmatterValues(lines, "tags").some(isNoAiTagName)) return true;
  if (index.tagIds.size > 0 && frontmatterValues(lines, "tagIds").some((id) => index.tagIds.has(id))) return true;
  return index.noteIds.size > 0 && frontmatterValues(lines, "id").some((id) => index.noteIds.has(id));
}

/** True when a markdown file's frontmatter tags include no-ai by name. */
export function markdownHasNoAiTag(text: string): boolean {
  return markdownIsNoAi(text);
}

/** Why an AI tool won't open a note's file. */
export const NO_AI_FILE_REFUSAL = "This note is tagged #no-ai, so Cairn doesn't send it to AI.";

/** What stands in for a no-ai note's changes in a diff sent to a model. */
export const NO_AI_DIFF_PLACEHOLDER = "(Changes to a note tagged #no-ai are left out.)";

/**
 * A git diff with the changes to no-ai notes taken out, for commit messages
 * and PR descriptions. Each `diff --git` section of a `.md` file is judged by
 * `isNoAi(path, texts)`, where `texts` are the file's old and new beginnings
 * as far as the diff shows them (a hunk that starts at line 1 holds the
 * frontmatter). A section judged no-ai keeps its header line, so the model
 * still sees that the file changed, and loses everything else.
 */
export function stripNoAiFromDiff(diff: string, isNoAi: (filePath: string, texts: string[]) => boolean): string {
  const parts = diff.split(/(?=^diff --git )/m);
  return parts.map((part) => {
    const header = /^diff --git a\/(.+?) b\/(.+)$/m.exec(part);
    if (!header || !/^diff --git /.test(part)) return part;
    const paths = [...new Set([header[1], header[2]])];
    if (!paths.some((p) => /\.(md|markdown)$/i.test(p))) return part;
    const oldLines: string[] = [];
    const newLines: string[] = [];
    let inFirst = false;
    for (const line of part.split("\n")) {
      if (line.startsWith("@@")) { if (inFirst) break; inFirst = /^@@ -[01](,\d+)? \+[01](,\d+)? @@/.test(line); if (!inFirst) break; continue; }
      if (!inFirst || line.startsWith("\\")) continue;
      const body = line.slice(1);
      if (line[0] === "-") oldLines.push(body);
      else if (line[0] === "+") newLines.push(body);
      else if (line[0] === " ") { oldLines.push(body); newLines.push(body); }
    }
    const texts = [oldLines.join("\n"), newLines.join("\n")].filter(Boolean);
    if (!paths.some((p) => isNoAi(p, texts))) return part;
    const first = part.slice(0, part.indexOf("\n") + 1 || part.length);
    return `${first.endsWith("\n") ? first : `${first}\n`}${NO_AI_DIFF_PLACEHOLDER}\n`;
  }).join("");
}

/** Lower-cased host of an endpoint URL, or null when it doesn't parse. */
export function endpointHost(baseUrl: string): string | null {
  try {
    let url = baseUrl.trim();
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(url)) url = `http://${url}`;
    return new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "") || null;
  } catch {
    return null;
  }
}

/**
 * True when a host is this machine or the local network: loopback, private
 * and link-local addresses, `.local` names and single-label LAN names.
 */
export function isLocalHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h) return false;
  if (h.endsWith(".local") || h.endsWith(".localhost")) return true;
  if (!h.includes(".") && !h.includes(":")) return true; // single-label LAN name, `localhost` included
  const cls = classifyHost(h);
  return cls === "loopback" || cls === "private" || cls === "link-local";
}

/**
 * The host a request to `baseUrl` would need the person's yes for, or null
 * when it needs none: a local host, a host they already allowed, or an
 * address that doesn't parse (the request fails on its own).
 */
export function hostNeedingConsent(baseUrl: string, allowed: ReadonlySet<string>): string | null {
  const host = endpointHost(baseUrl);
  if (!host || isLocalHost(host)) return null;
  return allowed.has(host) ? null : host;
}

/** Desktop's remembered answers (Settings → AI → Privacy). */
export interface AiConsentState {
  /** Ask before the first request to each cloud host. On by default. */
  askBeforeSending: boolean;
  /** Cloud hosts the person allowed, lower-cased. */
  allowedHosts: string[];
}

/** The question both apps ask, so desktop and iPhone read the same. */
export function aiConsentQuestion(host: string): { title: string; body: string } {
  return {
    title: `Send your data to ${host}?`,
    body: `To answer, Cairn sends your messages and the notes and tasks the assistant reads to ${host}, the AI provider you set up. Their privacy policy covers what happens to it there. Cairn doesn't send it anywhere else. Notes tagged #${NO_AI_TAG} are never sent.`,
  };
}

/** The error a declined (or not yet given) consent raises, with a message the person can act on. */
export class AiConsentDeclinedError extends Error {
  readonly host: string;
  constructor(host: string, unattended = false) {
    super(
      unattended
        ? `Cairn hasn't been allowed to send your notes to ${host} yet. Allow it in Settings → AI → Privacy, or run this once while you're at the app.`
        : `You chose not to send your notes and messages to ${host}. To use it, send again and choose Allow, or pick another provider in Settings → AI.`,
    );
    this.name = "AiConsentDeclinedError";
    this.host = host;
  }
}
