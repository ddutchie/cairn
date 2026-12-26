/**
 * Filesystem tools: read, write, edit, read_image, glob, grep. Same names and
 * argument shapes the model already knows. Write and edit refuse to touch an
 * existing file this session has not read, and write also refuses one that has
 * changed since (so nobody else's changes are replaced unseen).
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, open, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Type } from "typebox";
import { defineTool, type AgentTool } from "../tool-types";
import { runProcess } from "../../lib/proc";
import { lineEnding, replaceText, withLineEnding } from "../../../shared/text/replace-text";
import { clampMiddle, fail, ok, stringEnum } from "./schema";
import { EMPTY_NO_AI_INDEX, markdownIsNoAi, NO_AI_FILE_REFUSAL, type NoAiIndex } from "../../../shared/agent/ai-privacy";

/** A file as this session last read or wrote it. */
export interface ObservedFile {
  hash: string;
  /** Line ranges (1-based, inclusive) the model hasn't been shown. Empty once it has seen the whole file. */
  unseen: Array<[from: number, to: number]>;
}

export interface FsDeps {
  /** Session working directory; relative paths resolve against it. */
  cwd: string;
  /** What this session knows of each file, by absolute path. Pass the same map for the whole session. */
  observed?: Map<string, ObservedFile>;
  /** Absolute path of the ripgrep binary. */
  rgPath: string;
  /** The notes the person marked no-ai, so their files stay closed. Read per call. */
  noAi?: () => NoAiIndex;
}

const DEFAULT_READ_LIMIT = 2000;
const MAX_LINE_CHARS = 2000;
/** Room a page of `read` leaves for its "continue with offset" line. */
const CONTINUE_NOTE_CHARS = 100;
const MAX_SEARCH_BYTES = 256 * 1024;
const MAX_GLOB_RESULTS = 1000;
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

const hashOf = (content: Buffer | string) => createHash("sha1").update(content).digest("hex");

/** `ranges` without the lines `from` to `to`. */
function without(ranges: ObservedFile["unseen"], from: number, to: number): ObservedFile["unseen"] {
  return ranges.flatMap(([a, b]): ObservedFile["unseen"] => (to < a || from > b ? [[a, b]] : [...(a < from ? [[a, from - 1] as [number, number]] : []), ...(b > to ? [[to + 1, b] as [number, number]] : [])]));
}

const errText = (err: unknown) => (err instanceof Error ? err.message : String(err));

function rg(deps: FsDeps, args: string[], cwd: string, signal?: AbortSignal): Promise<{ stdout: string; stderr: string; code: number | null; truncated: boolean }> {
  return runProcess({
    file: deps.rgPath,
    args,
    cwd,
    signal,
    killTree: false,
    killSignal: "SIGTERM",
    maxChars: MAX_SEARCH_BYTES,
    keep: "head",
    maxStderrChars: 8_192,
    killOnCap: true,
  }).then((r) => {
    if (r.error) throw new Error(r.error);
    return { stdout: r.stdout, stderr: r.stderr, code: r.code, truncated: r.truncated };
  });
}

const NOTE_FILE = /\.(md|markdown)$/i;
const FRONTMATTER_BYTES = 16 * 1024;

/**
 * True when `file` is a markdown note the person marked no-ai ("never send to AI"),
 * judged by its frontmatter. Files that aren't markdown or can't be read are not.
 */
export async function isNoAiNoteFile(file: string, index: NoAiIndex = EMPTY_NO_AI_INDEX): Promise<boolean> {
  if (!NOTE_FILE.test(file)) return false;
  try {
    const fh = await open(file, "r");
    try {
      const buf = Buffer.alloc(FRONTMATTER_BYTES);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      return markdownIsNoAi(buf.subarray(0, bytesRead).toString("utf8"), index);
    } finally {
      await fh.close();
    }
  } catch {
    return false;
  }
}

/** `p` with symlinks resolved; the part that does not exist yet (a file about to be written) is kept as given. */
function realPath(p: string): string {
  let head = p;
  const tail: string[] = [];
  for (;;) {
    try { return path.join(realpathSync(head), ...tail); } catch { /* not there yet: try its parent */ }
    const parent = path.dirname(head);
    if (parent === head) return p;
    tail.unshift(path.basename(head));
    head = parent;
  }
}

/**
 * The path a call is judged by: where it really lands. A link inside the working directory that
 * points at `~/.ssh/id_ed25519` is reported as that file, not as the harmless-looking link. A target
 * inside the working directory is reported under `cwd` as given, so workspace rules still match
 * when `cwd` itself is reached through a link (`/tmp` on macOS).
 */
export function riskPath(cwd: string, p: string): string {
  const abs = path.resolve(cwd, p);
  const real = realPath(abs);
  const rel = path.relative(realPath(cwd), real);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel)) ? path.join(cwd, rel) : real;
}

/**
 * ripgrep output without the lines that come from no-ai notes. A line starts with
 * its file's path (`path:12:text`, `path-13-context`, `path:3` for counts, or the
 * bare path with -l), so each `.md` prefix of a line is checked.
 */
async function dropNoAiLines(stdout: string, bare: boolean, cwd: string, index: NoAiIndex): Promise<string> {
  if (!/\.(md|markdown)/i.test(stdout)) return stdout;
  const seen = new Map<string, Promise<boolean>>();
  const check = (p: string) => {
    const file = path.resolve(cwd, p);
    let hit = seen.get(file);
    if (!hit) { hit = isNoAiNoteFile(file, index); seen.set(file, hit); }
    return hit;
  };
  const lines = stdout.split("\n");
  const keep = await Promise.all(lines.map(async (line) => {
    if (bare) return !(await check(line));
    for (const m of line.matchAll(/\.(md|markdown)(?=[:-])/gi)) {
      if (await check(line.slice(0, m.index + m[0].length))) return false;
    }
    return true;
  }));
  return lines.filter((_, i) => keep[i]).join("\n");
}

export function fsTools(deps: FsDeps, opts: { readOnly?: boolean } = {}): AgentTool[] {
  const observed = deps.observed ?? new Map<string, ObservedFile>();
  const abs = (p: string) => path.resolve(deps.cwd, p);
  const judged = (p: string) => riskPath(deps.cwd, p);
  const noAiIndex = () => { try { return deps.noAi?.() ?? EMPTY_NO_AI_INDEX; } catch { return EMPTY_NO_AI_INDEX; } };

  const read = defineTool({
    name: "read",
    description: "Read a UTF-8 text file and return line-numbered content.",
    parameters: Type.Object({
      file_path: Type.String({ description: "Path to read; relative paths resolve against the session working directory." }),
      offset: Type.Optional(Type.Number({ description: "1-based first line to return. Defaults to 1." })),
      limit: Type.Optional(Type.Number({ description: `Maximum number of lines to return. Defaults to ${DEFAULT_READ_LIMIT}.` })),
    }),
    risk: (a) => ({ class: "READ", paths: [judged(a.file_path)] }),
    concurrency: "parallel",
    async execute(a, ctx) {
      const file = abs(a.file_path);
      if (await isNoAiNoteFile(file, noAiIndex())) return fail(NO_AI_FILE_REFUSAL);
      try {
        const buf = await readFile(file);
        if (buf.subarray(0, 8192).includes(0)) return fail(`${a.file_path} looks like a binary file`);
        const hash = hashOf(buf);
        const before = observed.get(file);
        const lines = buf.toString("utf8").split("\n");
        const start = Math.max(1, Math.floor(a.offset ?? 1));
        const limit = Math.max(1, Math.floor(a.limit ?? DEFAULT_READ_LIMIT));
        let unseen: ObservedFile["unseen"] = before?.hash === hash ? before.unseen : [[1, lines.length]];
        // Whole lines up to what the model gets of one result, so the loop never cuts the middle out of a page.
        let room = (ctx.maxResultChars ?? Infinity) - CONTINUE_NOTE_CHARS;
        const shown: string[] = [];
        for (const line of lines.slice(start - 1, start - 1 + limit)) {
          const n = start + shown.length;
          const row = `${String(n).padStart(6)}\t${line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line}`;
          room -= row.length + 1;
          if (room < 0 && shown.length > 0) break;
          shown.push(row);
          if (line.length <= MAX_LINE_CHARS) unseen = without(unseen, n, n);
        }
        observed.set(file, { hash, unseen });
        if (shown.length === 0) return ok(`(no lines at offset ${start}; the file has ${lines.length} lines)`);
        const next = start + shown.length;
        return ok(shown.join("\n") + (next <= lines.length ? `\n… ${lines.length - next + 1} more lines; continue with offset ${next}` : ""));
      } catch (err) {
        return fail(`Cannot read ${a.file_path}: ${errText(err)}`);
      }
    },
  });

  const readImage = defineTool({
    name: "read_image",
    description: "Read a PNG, JPEG, GIF or WebP image so you can look at it.",
    parameters: Type.Object({ file_path: Type.String({ description: "Image path." }) }),
    risk: (a) => ({ class: "READ", paths: [judged(a.file_path)] }),
    concurrency: "parallel",
    async execute(a) {
      const mime = IMAGE_TYPES[path.extname(a.file_path).toLowerCase()];
      if (!mime) return fail("Unsupported image type; use png, jpg, gif or webp");
      try {
        const buf = await readFile(abs(a.file_path));
        return { content: [{ type: "image", data: buf.toString("base64"), mimeType: mime }] };
      } catch (err) {
        return fail(`Cannot read ${a.file_path}: ${errText(err)}`);
      }
    },
  });

  const glob = defineTool({
    name: "glob",
    description: "Find files by glob pattern (respects .gitignore). Returns paths relative to the search directory.",
    parameters: Type.Object({
      pattern: Type.String({ description: "Glob such as **/*.ts" }),
      path: Type.Optional(Type.String({ description: "Directory to search. Defaults to the working directory." })),
    }),
    risk: (a) => ({ class: "READ", paths: [judged(a.path ?? ".")] }),
    concurrency: "parallel",
    async execute(a, ctx) {
      try {
        const dir = abs(a.path ?? ".");
        const r = await rg(deps, ["--files", "--hidden", "--glob", "!.git", "--glob", a.pattern, "--sort", "path"], dir, ctx.signal);
        if (r.code !== 0 && r.code !== 1) return fail(r.stderr.trim() || `glob failed (exit ${r.code})`);
        const listed = r.stdout.split("\n").filter(Boolean);
        const index = noAiIndex();
        const hidden = await Promise.all(listed.map((f) => isNoAiNoteFile(path.resolve(dir, f), index)));
        const files = listed.filter((_, i) => !hidden[i]);
        if (files.length === 0) return ok("No files matched");
        const shown = files.slice(0, MAX_GLOB_RESULTS);
        return ok(shown.join("\n") + (files.length > shown.length || r.truncated ? `\n… more matches; narrow the pattern` : ""));
      } catch (err) {
        return fail(`glob failed: ${errText(err)}`);
      }
    },
  });

  const grep = defineTool({
    name: "grep",
    description: "Search file contents with ripgrep (regex). Respects .gitignore.",
    parameters: Type.Object({
      pattern: Type.String({ description: "Regular expression." }),
      path: Type.Optional(Type.String({ description: "File or directory to search. Defaults to the working directory." })),
      glob: Type.Optional(Type.String({ description: "Only search files matching this glob." })),
      output_mode: Type.Optional(stringEnum(["content", "files_with_matches", "count"], { description: "content (default) shows matching lines." })),
      ignore_case: Type.Optional(Type.Boolean()),
      context: Type.Optional(Type.Number({ description: "Lines of context around each match (content mode)." })),
    }),
    risk: (a) => ({ class: "READ", paths: [judged(a.path ?? ".")] }),
    concurrency: "parallel",
    async execute(a, ctx) {
      const mode = a.output_mode ?? "content";
      const args = ["--hidden", "--glob", "!.git", "--max-columns", "500"];
      if (a.ignore_case) args.push("-i");
      if (a.glob) args.push("--glob", a.glob);
      if (mode === "files_with_matches") args.push("-l");
      else if (mode === "count") args.push("-c");
      else { args.push("-n", "--no-heading"); if (a.context) args.push("-C", String(Math.min(10, Math.max(0, Math.floor(a.context))))); }
      const target = abs(a.path ?? ".");
      args.push("-e", a.pattern, "--", target);
      const index = noAiIndex();
      if (await isNoAiNoteFile(target, index)) return fail(NO_AI_FILE_REFUSAL);
      try {
        const r = await rg(deps, args, deps.cwd, ctx.signal);
        if (r.code === 1 && !r.stdout) return ok("No matches");
        if (r.code !== 0 && r.code !== 1 && !r.truncated) return fail(r.stderr.trim() || `grep failed (exit ${r.code})`);
        const stdout = await dropNoAiLines(r.stdout, mode === "files_with_matches", deps.cwd, index);
        if (!stdout.trim()) return ok("No matches");
        return ok(clampMiddle(stdout, MAX_SEARCH_BYTES) + (r.truncated ? "\n… output truncated; narrow the search" : ""));
      } catch (err) {
        return fail(`grep failed: ${errText(err)}`);
      }
    },
  });

  if (opts.readOnly) return [read, readImage, glob, grep];

  const write = defineTool({
    name: "write",
    description: "Create or fully replace a UTF-8 text file. Read an existing file before overwriting it; prefer edit for targeted changes.",
    parameters: Type.Object({
      file_path: Type.String({ description: "Path to write." }),
      content: Type.String({ description: "Full text content." }),
    }),
    risk: (a) => ({ class: "WRITE_LOCAL", paths: [judged(a.file_path)] }),
    preview: (a) => a.content,
    async execute(a) {
      const file = abs(a.file_path);
      try {
        const current = await readFile(file).catch((err: NodeJS.ErrnoException) => { if (err.code === "ENOENT") return undefined; throw err; });
        const seen = observed.get(file);
        if (current && !seen) return fail(`Read ${a.file_path} before changing it`);
        if (current && seen?.hash !== hashOf(current)) return fail(`${a.file_path} has changed since you last read it. Read it again and keep those changes, or use edit.`);
        if (current && seen?.unseen.length) {
          const [from, to] = seen.unseen[0];
          return fail(`You have not seen all of ${a.file_path} (${from === to ? `line ${from}` : `lines ${from}-${to}`}${seen.unseen.length > 1 ? " and more" : ""}), so writing it would lose that text. Use edit, or read the rest first.`);
        }
        // The model never sees line endings, so a rewrite keeps the file's own.
        const content = current && lineEnding(current.toString("utf8")) === "\r\n" ? withLineEnding(a.content, "\r\n") : a.content;
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, content, "utf8");
        observed.set(file, { hash: hashOf(content), unseen: [] });
        return ok(`${current ? "Updated" : "Created"} ${a.file_path} (${a.content.split("\n").length} lines)`);
      } catch (err) {
        return fail(`Cannot write ${a.file_path}: ${errText(err)}`);
      }
    },
  });

  const edit = defineTool({
    name: "edit",
    description: "Edit an existing UTF-8 text file by replacing literal text. Read the file first.",
    parameters: Type.Object({
      file_path: Type.String({ description: "Path to edit." }),
      old_string: Type.String({ description: "Literal text to replace." }),
      new_string: Type.String({ description: "Replacement text; empty deletes the match." }),
      replace_all: Type.Optional(Type.Boolean({ description: "Replace every match. Otherwise old_string must appear exactly once." })),
    }),
    risk: (a) => ({ class: "WRITE_LOCAL", paths: [judged(a.file_path)] }),
    preview: (a) => `${a.old_string}\n→\n${a.new_string}`,
    async execute(a) {
      const file = abs(a.file_path);
      let text: string;
      try { text = await readFile(file, "utf8"); } catch (err) { return fail(`Cannot read ${a.file_path}: ${errText(err)}`); }
      const seen = observed.get(file);
      if (!seen) return fail(`Read ${a.file_path} before changing it`);
      if (!a.old_string) return fail("old_string must not be empty");
      if (a.old_string === a.new_string) return fail("old_string and new_string are identical");
      const { text: next, count } = replaceText(text, a.old_string, a.new_string, a.replace_all);
      if (count === 0) return fail(`old_string not found in ${a.file_path}`);
      if (count > 1 && !a.replace_all) return fail(`old_string appears ${count} times in ${a.file_path}; add context to make it unique or set replace_all`);
      if (next === text) return fail(`${a.file_path} already reads like new_string there; nothing was changed`);
      try { await writeFile(file, next, "utf8"); } catch (err) { return fail(`Cannot write ${a.file_path}: ${errText(err)}`); }
      // If someone else changed the file too, the model hasn't seen all of it: a later write must read it first.
      // Line numbers may have moved, so a part-read file counts as unread for `write`.
      if (seen.hash === hashOf(text)) observed.set(file, { hash: hashOf(next), unseen: seen.unseen.length ? [[1, next.split("\n").length]] : [] });
      return ok(`Edited ${a.file_path} (${a.replace_all ? count : 1} replacement${count > 1 && a.replace_all ? "s" : ""})`);
    },
  });

  return [read, write, edit, readImage, glob, grep];
}
