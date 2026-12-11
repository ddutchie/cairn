import { describe, it, expect, vi } from "vitest";
import { resolvePromptContext } from "./context-resolver";
import type { Note } from "@/types";

const tagged = { id: "n1", title: "Medical", type: "note", folder: "", tagIds: ["t1"], content: "SECRET-BODY", archivedAt: undefined } as unknown as Note;
const tags = [{ id: "t1", name: "No-AI" }];

describe("resolvePromptContext and #no-ai notes", () => {
  it("attaches a placeholder, never the body", async () => {
    const load = vi.fn(async () => "SECRET-LAZY");
    const out = await resolvePromptContext("see [[Medical]]", [tagged], [], [], null, load, tags);
    expect(out).toContain("tagged #no-ai");
    expect(out).not.toContain("SECRET");
    expect(load).not.toHaveBeenCalled();
  });

  it("attaches the body when the tag is someone else's", async () => {
    const out = await resolvePromptContext("see [[Medical]]", [tagged], [], [], null, undefined, [{ id: "t1", name: "health" }]);
    expect(out).toContain("SECRET-BODY");
  });
});
