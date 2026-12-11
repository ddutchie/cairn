import { describe, it, expect } from "vitest";
import { aiStatusLine, connectionsLine, shouldOfferSetup } from "./first-run-setup";

describe("shouldOfferSetup", () => {
  it("opens right after the first connect", () => {
    expect(shouldOfferSetup({ connectedNow: true, shownBefore: null })).toBe(true);
  });

  it("stays shut on a normal launch and after it was shown once", () => {
    expect(shouldOfferSetup({ connectedNow: false, shownBefore: null })).toBe(false);
    expect(shouldOfferSetup({ connectedNow: true, shownBefore: "1" })).toBe(false);
  });
});

describe("aiStatusLine", () => {
  it("names Apple Intelligence when that is the chosen provider", () => {
    expect(aiStatusLine({ pref: "apple", configured: false })).toBe("Apple Intelligence");
  });

  it("says when nothing is set up", () => {
    expect(aiStatusLine({ pref: "openai", configured: false, name: "OpenRouter", model: "m1" })).toBe("Not set up yet");
  });

  it("shows the provider and model once set up", () => {
    expect(aiStatusLine({ pref: "openai", configured: true, name: "OpenRouter", model: "m1" })).toBe("OpenRouter · m1");
    expect(aiStatusLine({ pref: "openai", configured: true, name: " ", model: "" })).toBe("Set up");
  });
});

describe("connectionsLine", () => {
  it("invites when nothing is installed", () => {
    expect(connectionsLine([])).toMatch(/^None yet/);
    expect(connectionsLine(["  "])).toMatch(/^None yet/);
  });

  it("names one or two, then counts the rest", () => {
    expect(connectionsLine(["Linear"])).toBe("Linear");
    expect(connectionsLine(["Linear", "Notion"])).toBe("Linear and Notion");
    expect(connectionsLine(["Linear", "Notion", "GitHub", "Jira"])).toBe("Linear, Notion and 2 more");
  });
});
