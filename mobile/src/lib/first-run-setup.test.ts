import { describe, it, expect } from "vitest";
import {
  aiStatusLine,
  connectionsLine,
  firstConnectStep,
  nextStep,
  onboardingSteps,
  prevStep,
  resumeStep,
  setupStartStep,
  setupSteps,
  shouldOfferSetup,
  shouldResumeSetup,
  stepProgress,
  syncMethods,
  voiceStatusLine,
} from "./first-run-setup";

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

describe("shouldResumeSetup", () => {
  it("resumes while setup is owed", () => {
    expect(shouldResumeSetup({ pending: "1", shownBefore: null })).toBe(true);
  });

  it("stays in the app once setup is done or was never owed", () => {
    expect(shouldResumeSetup({ pending: "1", shownBefore: "1" })).toBe(false);
    expect(shouldResumeSetup({ pending: "0", shownBefore: null })).toBe(false);
    expect(shouldResumeSetup({ pending: null, shownBefore: null })).toBe(false);
  });
});

describe("onboarding steps", () => {
  it("runs welcome and workspace before the setup steps", () => {
    expect(onboardingSteps({ voice: true })).toEqual(["welcome", "workspace", "ai", "tools", "voice", "done"]);
  });

  it("leaves voice out where the build can't hold a conversation", () => {
    expect(setupSteps({ voice: false })).toEqual(["ai", "tools", "done"]);
    expect(onboardingSteps({ voice: false })).not.toContain("voice");
  });

  it("counts progress across the whole flow", () => {
    const steps = onboardingSteps({ voice: true });
    expect(stepProgress(steps, "welcome")).toEqual({ index: 0, total: 6 });
    expect(stepProgress(steps, "ai")).toEqual({ index: 2, total: 6 });
    expect(stepProgress(steps, "done")).toEqual({ index: 5, total: 6 });
  });

  it("moves forward and back, and stops at the ends", () => {
    const steps = setupSteps({ voice: true });
    expect(nextStep(steps, "ai")).toBe("tools");
    expect(nextStep(steps, "voice")).toBe("done");
    expect(nextStep(steps, "done")).toBeNull();
    expect(prevStep(steps, "tools")).toBe("ai");
    expect(prevStep(steps, "ai")).toBeNull();
    expect(nextStep(steps, "welcome")).toBeNull();
  });

  it("welcomes a new phone and skips the welcome for someone coming back", () => {
    expect(firstConnectStep({ shownBefore: null })).toBe("welcome");
    expect(firstConnectStep({ shownBefore: "1" })).toBe("workspace");
  });
});

describe("syncMethods", () => {
  it("lists Dropbox only when this build has it", () => {
    expect(syncMethods({ dropbox: true })).toEqual(["icloud", "dropbox", "bucket"]);
    expect(syncMethods({ dropbox: false })).toEqual(["icloud", "bucket"]);
  });
});

describe("voiceStatusLine", () => {
  it("describes each state", () => {
    expect(voiceStatusLine({ supported: false, on: true, naturalVoice: true })).toBe("Needs a newer build of Cairn");
    expect(voiceStatusLine({ supported: true, on: false, naturalVoice: false })).toBe("Off. Turn it on any time in Settings.");
    expect(voiceStatusLine({ supported: true, on: true, naturalVoice: false })).toBe("On, with the iPhone voice");
    expect(voiceStatusLine({ supported: true, on: true, naturalVoice: true })).toBe("On, with the natural voice");
  });
});

describe("resumeStep", () => {
  const steps = setupSteps({ voice: false });
  it("starts at the first setup step with nothing saved", () => {
    expect(resumeStep(steps, null)).toBe("ai");
  });
  it("picks up at the saved step", () => {
    expect(resumeStep(steps, "tools")).toBe("tools");
  });
  it("starts over when this build no longer has the saved step", () => {
    expect(resumeStep(steps, "voice")).toBe("ai");
    expect(resumeStep(steps, "workspace")).toBe("ai");
  });
});

describe("setupStartStep", () => {
  const steps = setupSteps({ voice: true });
  it("resumes a first run at the saved step", () => {
    expect(setupStartStep({ steps, saved: "voice", replay: false })).toBe("voice");
  });
  it("starts a replay from Settings at the first step, whatever was saved", () => {
    expect(setupStartStep({ steps, saved: "voice", replay: true })).toBe("ai");
    expect(setupStartStep({ steps, saved: null, replay: true })).toBe("ai");
  });
});
