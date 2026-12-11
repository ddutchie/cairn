/**
 * Takes the changes to no-ai notes out of a git diff before it is sent to a model
 * for a commit message or a PR description (docs/plans/ai-privacy.md). A note's
 * section is judged by what the diff shows of its frontmatter and, when the
 * repository is known, by the file on disk.
 */
import { open } from "node:fs/promises";
import path from "node:path";
import { aiExcludedIndex, markdownIsNoAi, stripNoAiFromDiff, type NoAiIndex } from "../../shared/agent/ai-privacy";
import type { SyncDb } from "../../shared/sync/db-adapter";
import { git } from "./git-exec";

const FRONTMATTER_BYTES = 16 * 1024;

async function readHead(file: string): Promise<string | null> {
  try {
    const fh = await open(file, "r");
    try {
      const buf = Buffer.alloc(FRONTMATTER_BYTES);
      const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
      return buf.subarray(0, bytesRead).toString("utf8");
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** `diff` without the changes to notes tagged no-ai. `cwd` is any folder in the repository. */
export async function diffWithoutNoAiNotes(db: SyncDb, diff: string, cwd?: string): Promise<string> {
  if (!/\.(md|markdown)\b/i.test(diff)) return diff;
  let index: NoAiIndex;
  try { index = aiExcludedIndex(db); } catch { index = { noteIds: new Set(), tagIds: new Set() }; }
  let root: string | null = null;
  if (cwd) {
    root = await git(["rev-parse", "--show-toplevel"], cwd).then((out) => out.trim() || null, () => null);
  }
  // Read every note file the diff names first, so the check itself stays synchronous.
  const onDisk = new Map<string, string | null>();
  if (root) {
    const names = [...diff.matchAll(/^diff --git a\/(.+?) b\/(.+)$/gm)].flatMap((m) => [m[1], m[2]]);
    for (const name of new Set(names)) {
      if (!/\.(md|markdown)$/i.test(name)) continue;
      const file = path.resolve(root, name);
      const rel = path.relative(root, file);
      if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
      onDisk.set(name, await readHead(file));
    }
  }
  return stripNoAiFromDiff(diff, (name, texts) => {
    if (texts.some((t) => markdownIsNoAi(t, index))) return true;
    const head = onDisk.get(name);
    return head != null && markdownIsNoAi(head, index);
  });
}
