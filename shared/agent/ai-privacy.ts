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
 * True when a markdown file's frontmatter tags include no-ai, for text that
 * reaches a model as a file rather than as a note row (a `.md` path attached
 * to a chat). Reads `tags: [a, no-ai]`, `tags: no-ai` and a `- no-ai` list.
 */
export function markdownHasNoAiTag(text: string): boolean {
  const fm = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!fm) return false;
  const lines = fm[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^tags\s*:\s*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    const inline = m[1].replace(/^\[|\]$/g, "").split(",").map((t) => t.trim().replace(/^["']|["']$/g, ""));
    if (inline.some(isNoAiTagName)) return true;
    for (let j = i + 1; j < lines.length && /^\s*-\s*/.test(lines[j]); j++) {
      if (isNoAiTagName(lines[j].replace(/^\s*-\s*/, "").replace(/^["']|["']$/g, ""))) return true;
    }
  }
  return false;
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
