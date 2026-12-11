import { describe, expect, it } from "vitest";
import { approvalPrompt, canApproveBySpeech, isStopCommand, parseSpokenAnswer, type VoiceAsk } from "./approvals";

const base: VoiceAsk = { callId: "c1", nonce: "n1", tool: "ensure_note", risk: "WRITE_CAIRN", title: "ensure_note", source: "mode" };

describe("voice approvals", () => {
  it("lets a spoken yes approve only routine Cairn writes", () => {
    expect(canApproveBySpeech(base)).toBe(true);
    expect(canApproveBySpeech({ ...base, risk: "EXEC", tool: "bash" })).toBe(false);
    expect(canApproveBySpeech({ ...base, risk: "EXTERNAL", tool: "mcp__jira__create" })).toBe(false);
    expect(canApproveBySpeech({ ...base, escalation: true })).toBe(false);
    expect(canApproveBySpeech({ ...base, source: "rule" })).toBe(false);
    expect(canApproveBySpeech({ ...base, tool: "delete" })).toBe(false);
  });

  it("reads short answers and nothing else", () => {
    expect(parseSpokenAnswer("Yes.")).toBe("yes");
    expect(parseSpokenAnswer("um okay")).toBe("yes");
    expect(parseSpokenAnswer("No thanks")).toBe("no");
    expect(parseSpokenAnswer("yes but only the first one please")).toBe("unclear");
    expect(parseSpokenAnswer("")).toBe("unclear");
  });

  it("knows a stop command from a sentence about stopping", () => {
    expect(isStopCommand("Stop.")).toBe(true);
    expect(isStopCommand("ok cancel it")).toBe(true);
    expect(isStopCommand("stop the timer on my oven note")).toBe(false);
  });

  it("asks in plain words", () => {
    expect(approvalPrompt(base, "Create a note called Groceries")).toBe(
      "I need your OK for this: create a note called Groceries. Say yes to go ahead, or no.",
    );
    expect(approvalPrompt({ ...base, risk: "EXEC" }, "Run a command")).toContain("needs a click on the card");
  });

  it("says tap on the phone", () => {
    expect(approvalPrompt({ ...base, tool: "delete", risk: "WRITE_CAIRN" }, "Delete the note Plan", "tap")).toBe(
      "I need your OK for this: delete the note Plan. That one needs a tap on the card.",
    );
  });
});

describe("approval wording", () => {
  it("turns a transcript line into the step being asked about", async () => {
    const { actionForApproval } = await import("./approvals");
    expect(actionForApproval("Saved note Groceries")).toBe("save note Groceries");
    expect(actionForApproval("Ran npm test")).toBe("run npm test");
    expect(actionForApproval("Something else")).toBe("Something else");
  });
});
