import { describe, it, expect } from "vitest";
import { aiStatusLine, shouldOfferSetup } from "./first-run-setup";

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
