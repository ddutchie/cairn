import { describe, it, expect } from "vitest";
import {
  AiConsentDeclinedError, aiConsentQuestion, endpointHost, hostNeedingConsent, isLocalHost,
  isNoAiTagName, isNoteAiExcluded, markdownHasNoAiTag, markdownIsNoAi, NO_AI_DIFF_PLACEHOLDER, stripNoAiFromDiff,
} from "./ai-privacy";

describe("no-ai tag", () => {
  it("matches the tag name loosely", () => {
    for (const n of ["no-ai", "No-AI", "#no-ai", " NO-AI "]) expect(isNoAiTagName(n)).toBe(true);
    for (const n of ["noai", "no-ai-later", "", null, undefined]) expect(isNoAiTagName(n)).toBe(false);
  });

  it("checks a note's tag ids", () => {
    const name = (id: string) => ({ t1: "work", t2: "No-AI" } as Record<string, string>)[id];
    expect(isNoteAiExcluded(["t1", "t2"], name)).toBe(true);
    expect(isNoteAiExcluded(["t1"], name)).toBe(false);
    expect(isNoteAiExcluded(undefined, name)).toBe(false);
  });

  it("reads the tag from a markdown file's frontmatter", () => {
    expect(markdownHasNoAiTag("---\ntags: [work, no-ai]\n---\nBody")).toBe(true);
    expect(markdownHasNoAiTag("---\ntags: no-ai\n---\n")).toBe(true);
    expect(markdownHasNoAiTag("---\ntitle: X\ntags:\n  - work\n  - \"no-ai\"\n---\n")).toBe(true);
    expect(markdownHasNoAiTag("---\ntags: [work]\n---\nI mention no-ai in the body")).toBe(false);
    expect(markdownHasNoAiTag("No frontmatter #no-ai")).toBe(false);
  });
});

describe("no-ai note files", () => {
  const index = { noteIds: new Set(["n-secret"]), tagIds: new Set(["t-noai"]) };

  it("knows a Cairn note file by its tag ids or its note id", () => {
    expect(markdownIsNoAi("---\nid: n-1\ntagIds:\n  - t-work\n  - t-noai\n---\nBody", index)).toBe(true);
    expect(markdownIsNoAi("---\nid: n-1\ntagIds: [t-work, t-noai]\n---\n", index)).toBe(true);
    expect(markdownIsNoAi("---\nid: 'n-secret'\ntagIds: []\n---\n", index)).toBe(true);
    expect(markdownIsNoAi("---\nid: n-1\ntagIds:\n  - t-work\n---\n", index)).toBe(false);
    // Without the index only a tag written by name counts.
    expect(markdownIsNoAi("---\nid: n-secret\ntagIds: [t-noai]\n---\n")).toBe(false);
    expect(markdownIsNoAi("---\ntags: [no-ai]\n---\n")).toBe(true);
  });

  const section = (file: string, hunk: string) => `diff --git a/${file} b/${file}\nindex 1..2 100644\n--- a/${file}\n+++ b/${file}\n${hunk}`;
  const code = section("src/a.ts", "@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;\n");
  const secret = section("notes/plan.md", "@@ -1,5 +1,5 @@\n ---\n tags: [no-ai]\n ---\n-Old secret plan\n+New secret plan\n");
  const open = section("notes/open.md", "@@ -1,4 +1,4 @@\n ---\n tags: [work]\n ---\n-old\n+new\n");

  it("leaves a no-ai note's changes out of a diff and keeps the rest", () => {
    const out = stripNoAiFromDiff(code + secret + open, (_p, texts) => texts.some((t) => markdownIsNoAi(t)));
    expect(out).toContain("const a = 2;");
    expect(out).toContain("+new");
    expect(out).toContain("diff --git a/notes/plan.md b/notes/plan.md");
    expect(out).toContain(NO_AI_DIFF_PLACEHOLDER);
    expect(out).not.toContain("secret plan");
  });

  it("asks about a note whose frontmatter the diff doesn't show, by path", () => {
    const later = section("notes/plan.md", "@@ -40,2 +40,2 @@\n-Old secret plan\n+New secret plan\n");
    const asked: string[][] = [];
    const out = stripNoAiFromDiff(code + later, (p, texts) => { asked.push(texts); return p === "notes/plan.md"; });
    expect(out).not.toContain("secret plan");
    expect(asked).toEqual([[]]);
  });

  it("never asks about files that aren't notes", () => {
    let asked = 0;
    expect(stripNoAiFromDiff(code, () => { asked++; return true; })).toBe(code);
    expect(asked).toBe(0);
  });
});

describe("which providers need a yes", () => {
  it("treats this machine and the local network as local", () => {
    for (const h of ["localhost", "127.0.0.1", "::1", "10.0.0.4", "192.168.1.20", "172.16.3.1", "studio.local", "gpubox"]) {
      expect(isLocalHost(h), h).toBe(true);
    }
    for (const h of ["api.openai.com", "openrouter.ai", "8.8.8.8"]) expect(isLocalHost(h), h).toBe(false);
  });

  it("reads the host from a base URL or a bare host", () => {
    expect(endpointHost("https://API.openai.com/v1")).toBe("api.openai.com");
    expect(endpointHost("api.anthropic.com")).toBe("api.anthropic.com");
    expect(endpointHost("http://[::1]:8080/v1")).toBe("::1");
    expect(endpointHost("")).toBeNull();
  });

  it("asks only for a cloud host not yet allowed", () => {
    expect(hostNeedingConsent("https://api.openai.com/v1", new Set())).toBe("api.openai.com");
    expect(hostNeedingConsent("https://api.openai.com/v1", new Set(["api.openai.com"]))).toBeNull();
    expect(hostNeedingConsent("http://127.0.0.1:11434/v1", new Set())).toBeNull();
  });

  it("words the question like the iPhone app and names the tag", () => {
    const q = aiConsentQuestion("api.openai.com");
    expect(q.title).toBe("Send your data to api.openai.com?");
    expect(q.body).toContain("#no-ai");
  });

  it("points an unattended run to Settings", () => {
    expect(new AiConsentDeclinedError("x.ai", true).message).toMatch(/Settings → AI → Privacy/);
    expect(new AiConsentDeclinedError("x.ai").message).toMatch(/chose not to/);
  });
});
