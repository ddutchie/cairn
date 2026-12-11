import { describe, expect, it } from "vitest";

import { canApproveBySpeech } from "@cairn/shared/voice/approvals";

import { spokenAskFor } from "./asks";

describe("spokenAskFor", () => {
  it("reads a delete card and asks for a tap", () => {
    const { ask, prompt } = spokenAskFor({ id: 4, title: "Delete the note “Plan”?", confirmLabel: "Delete note" });
    expect(ask.callId).toBe("confirm-4");
    expect(prompt).toBe("I need your OK for this: delete the note Plan. That one needs a tap on the card.");
  });

  it("never lets a spoken yes answer a card", () => {
    const { ask } = spokenAskFor({ id: 1, title: "Allow this change?", confirmLabel: "Allow", tone: "neutral" });
    expect(canApproveBySpeech(ask)).toBe(false);
  });
});
