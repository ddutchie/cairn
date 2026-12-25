/**
 * How much of a tool result the model gets. Past the limit it sees the start and the end, and the
 * whole text is saved beside the session's log, where `get_full_output` reads it. Every tool goes
 * through this in the loop, so a connector that answers with megabytes can't fill the context.
 */
import { randomBytes } from "node:crypto";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { CHARS_PER_TOKEN } from "../../shared/agent/token-estimate";
import { sessionDir } from "./session/log";
import type { ToolOutput } from "./tool-types";

export const FULL_OUTPUT_TOOL = "get_full_output";

const MAX_RESULT_CHARS = 50_000;
/** One result may take at most this share of the context window. JSON is about 2.4 characters a token, not 4, so it really takes up to 20%. */
const MAX_WINDOW_SHARE = 0.12;
const MIN_RESULT_CHARS = 6_000;
/** Nothing past this is saved. */
const MAX_SAVED_CHARS = 5_000_000;
const OUTPUT_DIR = "outputs";
const OUTPUT_ID = /^[a-f0-9]{12}$/;

/** The most characters of one result the model gets: the tool's own limit or the general one, less for a small window. */
export function resultLimit(contextWindow: number, toolMax = MAX_RESULT_CHARS): number {
  if (toolMax === Infinity) return Infinity;
  const share = contextWindow > 0 ? Math.max(MIN_RESULT_CHARS, Math.floor(contextWindow * MAX_WINDOW_SHARE * CHARS_PER_TOKEN)) : Infinity;
  return Math.min(toolMax, MAX_RESULT_CHARS, share);
}

/** Save a full result; returns its id. */
export async function saveOutput(root: string, sessionId: string, text: string): Promise<string> {
  const id = randomBytes(6).toString("hex");
  const dir = path.join(sessionDir(root, sessionId), OUTPUT_DIR);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, `${id}.txt`), text.slice(0, MAX_SAVED_CHARS), { mode: 0o600 });
  return id;
}

/** A saved result of this session, or undefined when there is none by that id. */
export async function readOutput(root: string, sessionId: string, id: string): Promise<string | undefined> {
  if (!OUTPUT_ID.test(id)) return undefined;
  return readFile(path.join(sessionDir(root, sessionId), OUTPUT_DIR, `${id}.txt`), "utf8").catch(() => undefined);
}

/** A fork's conversation names its source's saved results, so it gets a copy of them. */
export async function copyOutputs(root: string, from: string, to: string): Promise<void> {
  await cp(path.join(sessionDir(root, from), OUTPUT_DIR), path.join(sessionDir(root, to), OUTPUT_DIR), { recursive: true })
    .catch((err: NodeJS.ErrnoException) => { if (err.code !== "ENOENT") throw err; });
}

/**
 * Cut an oversized result to `max` characters. `save` keeps the whole text and returns its id;
 * without it (or when saving fails) the note asks for a narrower call instead.
 */
export async function limitOutput(out: ToolOutput, max: number, save?: (text: string) => Promise<string>): Promise<ToolOutput> {
  const text = typeof out.content === "string" ? out.content : out.content.map((b) => (b.type === "text" ? b.text : "")).filter(Boolean).join("\n");
  if (text.length <= max) return out;
  const id = await save?.(text).catch(() => undefined);
  const half = Math.floor(max / 2);
  const where = `showing the first and last ${half} of ${text.length} characters`;
  const note = id
    ? `[result cut: ${where}. For the rest call ${FULL_OUTPUT_TOOL} with id "${id}" and offset ${half}, or search.]`
    : `[result cut: ${where}. Narrow the call to see the rest.]`;
  const cut = `${text.slice(0, half)}\n… ${note} …\n${text.slice(text.length - half)}`;
  if (typeof out.content === "string") return { ...out, content: cut };
  return { ...out, content: [{ type: "text", text: cut }, ...out.content.filter((b) => b.type !== "text")] };
}
