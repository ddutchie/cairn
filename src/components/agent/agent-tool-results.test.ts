import { describe, expect, it } from "vitest";
import { subagentToolDonePatch, toolResultPatch } from "./agent-tool-results";

const long = "x".repeat(16_000);

describe("coding-session tool results", () => {
  it("keeps a capped copy of a long result but counts all of it", () => {
    const patch = toolResultPatch({ name: "bash", ok: true, output: long });
    expect(patch.output!.length).toBeLessThanOrEqual(8_000);
    expect(patch.resultTokens).toBe(4_000);
    expect(patch).toMatchObject({ running: false, ok: true, label: "bash" });
  });

  it("drops a read-only tool's output but keeps its estimate", () => {
    const patch = toolResultPatch({ name: "read", ok: true, output: long });
    expect(patch.output).toBeUndefined();
    expect(patch.resultTokens).toBe(4_000);
  });

  it("does the same for a subagent's calls", () => {
    const bash = subagentToolDonePatch({ tool: "bash", output: long });
    expect(bash.output!.length).toBeLessThanOrEqual(8_000);
    expect(bash.resultTokens).toBe(4_000);
    expect(bash.ok).toBe(true);
    const read = subagentToolDonePatch({ tool: "grep", ok: true, output: long });
    expect(read.output).toBeUndefined();
    expect(read.resultTokens).toBe(4_000);
  });

  it("counts the error of a failed call", () => {
    expect(toolResultPatch({ name: "bash", ok: false, error: "e".repeat(400) }).resultTokens).toBe(100);
  });

  it("still links the note a Cairn tool touched", () => {
    const patch = toolResultPatch({ name: "ensure_note", ok: true, output: JSON.stringify({ id: "n1", title: "Plan" }) });
    expect(patch.cairnRef).toEqual({ type: "note", id: "n1", title: "Plan" });
  });
});
