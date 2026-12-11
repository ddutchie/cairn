import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NO_AI_DIFF_PLACEHOLDER } from "../../shared/agent/ai-privacy";
import type { SyncDb } from "../../shared/sync/db-adapter";
import { diffWithoutNoAiNotes } from "./no-ai-diff";

// Just enough of a database: one tag called no-ai and the note that carries it.
const db = {
  prepare: (sql: string) => ({
    all: () => (sql.includes("FROM tags") ? [{ id: "t-noai", name: "no-ai" }] : [{ id: "n-secret" }]),
  }),
} as unknown as SyncDb;

const frontmatter = "---\nid: n-secret\ntagIds:\n  - t-noai\n---\n";
const filler = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n");

describe("diffWithoutNoAiNotes", () => {
  it("cuts a no-ai note's changes, judging it by the file when the diff doesn't show its frontmatter", async () => {
    const repo = await mkdtemp(path.join(os.tmpdir(), "no-ai-diff-"));
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd: repo, encoding: "utf8" });
    git("init", "-q");
    await mkdir(path.join(repo, "notes"));
    await writeFile(path.join(repo, "notes", "plan.md"), `${frontmatter}${filler}\nold secret\n`);
    await writeFile(path.join(repo, "a.ts"), "export const a = 1;\n");
    git("add", ".");
    git("commit", "-qm", "init");
    await writeFile(path.join(repo, "notes", "plan.md"), `${frontmatter}${filler}\nnew secret\n`);
    await writeFile(path.join(repo, "a.ts"), "export const a = 2;\n");
    const diff = git("diff");
    expect(diff).toContain("new secret");

    const out = await diffWithoutNoAiNotes(db, diff, path.join(repo, "notes"));
    expect(out).toContain("export const a = 2;");
    expect(out).toContain(NO_AI_DIFF_PLACEHOLDER);
    expect(out).not.toContain("secret");

    // Without the repository the file can't be checked, so only what the diff shows counts.
    expect(await diffWithoutNoAiNotes(db, diff)).toContain("new secret");
  });
});
