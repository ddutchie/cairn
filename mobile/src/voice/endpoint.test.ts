import { describe, expect, it } from "vitest";

import { EchoReference, looksLikeEcho, UtteranceTracker } from "./endpoint";

const quiet = { speaking: false };

describe("UtteranceTracker", () => {
  it("starts on the first words and completes after the quiet time", () => {
    const t = new UtteranceTracker({ silenceMs: 900 });
    expect(t.result("", false, 0, quiet)).toEqual([]);
    expect(t.result("add milk", false, 100, quiet)).toEqual([{ type: "speech-start" }]);
    expect(t.result("add milk to", false, 400, quiet)).toEqual([]);
    expect(t.tick(1200)).toEqual([]);
    expect(t.tick(1300)).toEqual([{ type: "utterance", text: "add milk to" }]);
    expect(t.hearing).toBe(false);
    expect(t.tick(5000)).toEqual([]);
  });

  it("an unchanged repeat doesn't push the end back", () => {
    const t = new UtteranceTracker({ silenceMs: 500 });
    t.result("hello there", false, 0, quiet);
    t.result("hello there", false, 400, quiet);
    expect(t.tick(500)).toEqual([{ type: "utterance", text: "hello there" }]);
  });

  it("completes at once when the recognizer says final", () => {
    const t = new UtteranceTracker();
    expect(t.result("stop", true, 0, quiet)).toEqual([{ type: "speech-start" }, { type: "utterance", text: "stop" }]);
  });

  it("needs two words to talk over Cairn", () => {
    const t = new UtteranceTracker();
    const speaking = { speaking: true, spoken: "I moved three cards to Done." };
    expect(t.result("uh", false, 0, speaking)).toEqual([]);
    expect(t.result("wait actually", false, 100, speaking)).toEqual([{ type: "speech-start" }]);
  });

  it("lets a lone stop talk over Cairn, unless Cairn said it", () => {
    const t = new UtteranceTracker();
    expect(t.result("stop", true, 0, { speaking: true, spoken: "I moved three cards to Done." })).toEqual([
      { type: "speech-start" },
      { type: "utterance", text: "stop" },
    ]);
    const u = new UtteranceTracker();
    expect(u.result("cancel", false, 0, { speaking: true, spoken: "I can cancel the meeting." })).toEqual([]);
    expect(u.result("uh", false, 0, { speaking: true, spoken: "I moved three cards to Done." })).toEqual([]);
  });

  it("ignores Cairn's own sentence leaking back", () => {
    const t = new UtteranceTracker();
    const speaking = { speaking: true, spoken: "I moved three cards to Done." };
    expect(t.result("three cards to done", false, 0, speaking)).toEqual([]);
    expect(t.hearing).toBe(false);
  });

  it("ignores Cairn's last sentence arriving just after it stopped, but not a short answer", () => {
    const t = new UtteranceTracker();
    const after = { speaking: false, trailing: "Should I move three cards to Done? Say yes or no." };
    expect(t.result("move three cards to done", false, 0, after)).toEqual([]);
    expect(t.result("yes", true, 100, after)).toEqual([{ type: "speech-start" }, { type: "utterance", text: "yes" }]);
    expect(t.result("put them in Archive", false, 200, after)).toEqual([{ type: "speech-start" }]);
  });

  it("drops an utterance that starts on a short word and turns out to be Cairn's sentence", () => {
    const t = new UtteranceTracker();
    const after = { speaking: false, trailing: "Okay, I moved the cards." };
    expect(t.result("okay", false, 0, after)).toEqual([{ type: "speech-start" }]);
    expect(t.result("okay I moved the cards", true, 300, after)).toEqual([{ type: "utterance", text: "" }]);
    expect(t.result("okay", true, 1000, after)).toEqual([{ type: "speech-start" }, { type: "utterance", text: "okay" }]);
    expect(t.result("okay", false, 2000, after)).toEqual([{ type: "speech-start" }]);
    expect(t.result("okay put them in Archive", true, 2300, after)).toEqual([{ type: "utterance", text: "okay put them in Archive" }]);
  });

  it("reset drops a half-heard utterance", () => {
    const t = new UtteranceTracker();
    t.result("add a task", false, 0, quiet);
    t.reset();
    expect(t.tick(10_000)).toEqual([]);
  });
});

describe("looksLikeEcho", () => {
  it("compares words, ignoring case and punctuation", () => {
    expect(looksLikeEcho("Moved three cards", "I moved three cards to Done.")).toBe(true);
    expect(looksLikeEcho("no wait stop", "I moved three cards to Done.")).toBe(false);
    expect(looksLikeEcho("anything", undefined)).toBe(false);
  });
});

describe("looksLikeEcho and corrections", () => {
  const spoken = "I will move the three cards to Done.";
  it("hears a negation Cairn didn't say", () => {
    expect(looksLikeEcho("Never move the three cards to Done", spoken)).toBe(false);
    expect(looksLikeEcho("Don’t move the three cards to Done", spoken)).toBe(false);
  });
  it("still treats Cairn's own sentence as echo", () => {
    expect(looksLikeEcho("I will move the three cards to Done", spoken)).toBe(true);
    expect(looksLikeEcho("I will not move them", "I will not move them.")).toBe(true);
  });

  it("hears Cairn's sentence with its negation left out", () => {
    expect(looksLikeEcho("do move it to done", "Do not move it to Done.")).toBe(false);
    expect(looksLikeEcho("I will move them", "I will not move them.")).toBe(false);
    // A piece from after the negation is still Cairn's.
    expect(looksLikeEcho("move it to done", "Do not move it to Done.")).toBe(true);
  });
});

describe("looksLikeEcho and word order", () => {
  const spoken = "Move the card to Done, not Archive.";
  it("hears the same words rearranged as the user", () => {
    expect(looksLikeEcho("Move the card to Archive, not Done", spoken)).toBe(false);
  });
  it("hears a swap inside a long sentence, where most words still line up", () => {
    const long = "Please move the card for this task to Done, not Archive.";
    expect(looksLikeEcho("Please move the card for this task to Archive, not Done", long)).toBe(false);
    expect(looksLikeEcho("Please move the card for this task to Done not Archive", long)).toBe(true);
    // One misheard word is still Cairn's own voice.
    expect(looksLikeEcho("Please move the cart for this task to Done not Archive", long)).toBe(true);
  });
  it("still treats a repeat, or a stretch of it, as echo", () => {
    expect(looksLikeEcho("Move the card to Done not Archive", spoken)).toBe(true);
    expect(looksLikeEcho("card to Done", spoken)).toBe(true);
  });
});

describe("EchoReference", () => {
  it("holds the sentence playing and the one before, and nothing queued", () => {
    const echo = new EchoReference();
    echo.started("One.");
    echo.started("Two.");
    echo.started("Three.");
    expect(echo.text).toBe("Two. Three.");
    echo.clear();
    expect(echo.text).toBe("");
  });
});
