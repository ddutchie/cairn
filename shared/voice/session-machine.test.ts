import { describe, expect, it } from "vitest";
import { initialVoiceState, LIMIT_NOTICE, stepVoice, type VoiceEffect, type VoiceEvent, type VoiceState } from "./session-machine";
import { REST_IN_THREAD } from "./context";
import { SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE } from "./speakable";
import type { VoiceAsk } from "./approvals";

function run(events: VoiceEvent[], start: VoiceState = initialVoiceState()) {
  let state = start;
  const effects: VoiceEffect[] = [];
  for (const e of events) {
    const r = stepVoice(state, e, { maxSpokenChars: 60 });
    state = r.state;
    effects.push(...r.effects);
  }
  return { state, effects };
}

const ask: VoiceAsk = { callId: "c1", nonce: "n1", tool: "ensure_note", risk: "WRITE_CAIRN", title: "ensure_note", source: "mode" };

describe("voice session machine", () => {
  it("turns an utterance into a prompt and speaks the reply", () => {
    const { state, effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "speech-start" },
      { type: "speech-end" },
      { type: "transcript", text: "What's on today?" },
      { type: "turn-start" },
      { type: "reply-sentence", text: "Two meetings." },
    ]);
    expect(effects.map((e) => e.type)).toEqual(["begin-recording", "end-recording", "prompt", "speak"]);
    expect(state.phase).toBe("speaking");
  });

  it("barge-in stops playback but leaves the turn running", () => {
    const { state, effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: "Here is a long answer." },
      { type: "speech-start" },
      { type: "reply-sentence", text: "More of it." },
      { type: "speech-end" },
    ]);
    expect(effects.some((e) => e.type === "stop-playback")).toBe(true);
    expect(effects.some((e) => e.type === "abort-turn")).toBe(false);
    expect(effects.filter((e) => e.type === "speak")).toHaveLength(1);
    // The reply arriving mid-sentence doesn't lose what the user was saying.
    expect(effects).toContainEqual({ type: "end-recording", transcribe: true });
    expect(state.phase).toBe("transcribing");
    expect(state.turnRunning).toBe(true);
  });

  it("aborts the turn when the user says stop", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "transcript", text: "stop" },
    ]);
    expect(effects.some((e) => e.type === "abort-turn")).toBe(true);
  });

  it("caps a long reply and points to the thread", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: "This first sentence is about forty chars." },
      { type: "reply-sentence", text: "This second one pushes it past the limit for sure." },
      { type: "reply-sentence", text: "And this is skipped." },
    ]);
    const spoken = effects.flatMap((e) => (e.type === "speak" ? [e.text] : []));
    expect(spoken).toEqual(["This first sentence is about forty chars.", REST_IN_THREAD]);
  });

  it("ignores speech until the approval question has played", () => {
    const asked = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "approval-asked", ask, prompt: "I need your OK." },
      { type: "speech-start" },
    ]);
    expect(asked.effects.some((e) => e.type === "begin-recording")).toBe(false);

    const answered = run(
      [{ type: "sentence-done" }, { type: "speech-start" }, { type: "speech-end" }, { type: "transcript", text: "yes" }],
      asked.state,
    );
    expect(answered.effects).toContainEqual({ type: "respond-approval", callId: "c1", nonce: "n1", approved: true });
  });

  it("never approves a risky ask by voice", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "approval-asked", ask: { ...ask, risk: "EXEC", tool: "bash" }, prompt: "Needs a click." },
      { type: "sentence-done" },
      { type: "transcript", text: "yes" },
    ]);
    expect(effects.some((e) => e.type === "respond-approval")).toBe(false);
  });

  it("says tap when the card is answered on a phone", () => {
    let state = initialVoiceState();
    const effects: VoiceEffect[] = [];
    for (const e of [
      { type: "start", mode: "hands-free" },
      { type: "approval-asked", ask: { ...ask, tool: "delete" }, prompt: "Needs a tap." },
      { type: "sentence-done" },
      { type: "speech-start" },
      { type: "speech-end" },
      { type: "transcript", text: "yes" },
    ] as VoiceEvent[]) {
      const r = stepVoice(state, e, { cardAction: "tap" });
      state = r.state;
      effects.push(...r.effects);
    }
    expect(effects).toContainEqual({ type: "speak", text: "That one needs a tap on the card.", kind: "notice" });
    expect(effects.some((e) => e.type === "respond-approval")).toBe(false);
  });

  it("queues speech said during a turn as the next prompt", () => {
    const { effects } = run([
      { type: "start", mode: "push-to-talk" },
      { type: "turn-start" },
      { type: "transcript", text: "Also add milk" },
    ]);
    expect(effects).toContainEqual({ type: "prompt", text: "Also add milk" });
  });

  const askedAndAnswering = (a: VoiceAsk): VoiceEvent[] => [
    { type: "approval-asked", ask: a, prompt: "Should I save note Groceries?" },
    { type: "sentence-done" },
    { type: "speech-start" },
    { type: "speech-end" },
  ];

  it("doesn't apply a late yes to a different approval", () => {
    const other: VoiceAsk = { ...ask, callId: "c2", nonce: "n2" };
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      ...askedAndAnswering(ask),
      { type: "approval-resolved", callId: "c1" },
      { type: "approval-asked", ask: other, prompt: "Should I save note Budget?" },
      { type: "transcript", text: "yes" },
    ]);
    expect(effects.some((e) => e.type === "respond-approval")).toBe(false);
    expect(effects.some((e) => e.type === "prompt")).toBe(false);
  });

  it("still applies a yes to the approval it answers", () => {
    const { effects } = run([{ type: "start", mode: "hands-free" }, { type: "turn-start" }, ...askedAndAnswering(ask), { type: "transcript", text: "yes" }]);
    expect(effects).toContainEqual({ type: "respond-approval", callId: "c1", nonce: "n1", approved: true });
  });

  it("stop during an approval declines it and cancels the turn", () => {
    const { effects } = run([{ type: "start", mode: "hands-free" }, { type: "turn-start" }, ...askedAndAnswering(ask), { type: "transcript", text: "stop" }]);
    expect(effects).toContainEqual({ type: "respond-approval", callId: "c1", nonce: "n1", approved: false });
    expect(effects.some((e) => e.type === "abort-turn")).toBe(true);
    // The cancel goes first, so declining can't let another prepared call start.
    const abortAt = effects.findIndex((e) => e.type === "abort-turn");
    const declineAt = effects.findIndex((e) => e.type === "respond-approval");
    expect(abortAt).toBeLessThan(declineAt);
  });

  it("a plain no declines without cancelling the turn", () => {
    const { effects } = run([{ type: "start", mode: "hands-free" }, { type: "turn-start" }, ...askedAndAnswering(ask), { type: "transcript", text: "no" }]);
    expect(effects).toContainEqual({ type: "respond-approval", callId: "c1", nonce: "n1", approved: false });
    expect(effects.some((e) => e.type === "abort-turn")).toBe(false);
  });

  it("caps an oversized first sentence too", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: `${"word ".repeat(30)}end.` },
    ]);
    const spoken = effects.filter((e): e is Extract<VoiceEffect, { type: "speak" }> => e.type === "speak");
    expect(spoken[0].text.length).toBeLessThanOrEqual(60);
    expect(spoken.at(-1)?.text).toBe(REST_IN_THREAD);
  });

  it("says numbers in status lines and approval questions as words", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "tool-status", text: "Opening Budget 2026." },
    ]);
    expect(effects).toContainEqual({ type: "speak", text: "Opening Budget twenty twenty six.", kind: "status" });
  });

  it("says so when a recording is cut at the length limit, and still sends it", () => {
    const { effects } = run([{ type: "start", mode: "push-to-talk" }, { type: "speech-start" }, { type: "speech-end", limit: true }]);
    expect(effects).toContainEqual({ type: "end-recording", transcribe: true });
    expect(effects.some((e) => e.type === "speak" && e.text === LIMIT_NOTICE)).toBe(true);
  });
  it("forgets the last thread's running turn when the chat moves to another thread", () => {
    // A turn was running in the old thread, voice was stopped, the chat switched threads.
    const { state, effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "stop" },
      { type: "session-changed" },
      { type: "start", mode: "hands-free", turnRunning: false },
      { type: "speech-start" },
      { type: "speech-end" },
      { type: "transcript", text: "What's next?" },
    ]);
    expect(state.turnRunning).toBe(false);
    expect(state.phase).toBe("listening");
    // Sent as a new prompt, not "I'll do that next".
    expect(effects.filter((e) => e.type === "speak")).toEqual([]);
    expect(effects.some((e) => e.type === "prompt")).toBe(true);
  });

  it("knows a reply is on its way when voice starts mid-turn", () => {
    const { state } = run([{ type: "start", mode: "push-to-talk", turnRunning: true }]);
    expect(state.turnRunning).toBe(true);
    expect(state.phase).toBe("thinking");
  });
});

describe("tapping to interrupt", () => {
  it("stops the voice, drops the rest of the reply and keeps the turn running", () => {
    const { state, effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: "First." },
      { type: "interrupt" },
      { type: "reply-sentence", text: "Second." },
    ]);
    expect(effects.filter((e) => e.type === "stop-playback")).toHaveLength(1);
    expect(effects.filter((e) => e.type === "speak")).toHaveLength(1);
    expect(effects.some((e) => e.type === "abort-turn")).toBe(false);
    expect(state.phase).toBe("thinking");
  });

  it("does nothing when Cairn isn't speaking", () => {
    const { state, effects } = run([{ type: "start", mode: "hands-free" }, { type: "interrupt" }]);
    expect(effects).toEqual([]);
    expect(state.phase).toBe("listening");
  });
});

describe("secrets", () => {
  const key = "ghp_" + "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const said = (effects: VoiceEffect[]) => effects.flatMap((e) => (e.type === "speak" ? [e.text] : [])).join(" ");

  it("never speaks a secret in a reply, a status line or an approval", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: `Use ${key}.` },
      { type: "sentence-done" },
      { type: "tool-status", text: `Calling the API with ${key}` },
      { type: "sentence-done" },
      { type: "approval-asked", ask, action: `run curl with token ${key}`, prompt: `I need your OK for this: run curl with ${key}.` },
    ]);
    expect(said(effects)).not.toContain("ABCDEF");
    expect(said(effects)).not.toMatch(/zero one two three/);
    expect(said(effects)).toContain("a secret token");
  });

  it("doesn't count the code or table pointer against the reading limit", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: SPOKEN_CODE_NOTE },
      { type: "reply-sentence", text: SPOKEN_TABLE_NOTE },
      { type: "reply-sentence", text: "Here is the part that matters, in forty chars." },
    ]);
    const said = effects.filter((e) => e.type === "speak").map((e) => (e as { text: string }).text);
    expect(said).toEqual([SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE, "Here is the part that matters, in forty chars."]);
  });

  it("doesn't count a pointer that the stream joined to the next sentence", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: "Here is the part that matters, in forty chars." },
      { type: "reply-sentence", text: `${SPOKEN_TABLE_NOTE} Done.` },
    ]);
    const said = effects.filter((e) => e.type === "speak").map((e) => (e as { text: string }).text);
    expect(said).toEqual(["Here is the part that matters, in forty chars.", `${SPOKEN_TABLE_NOTE} Done.`]);
  });

  it("cuts a long first sentence on its own budget when a pointer is joined to it", () => {
    const { effects } = run([
      { type: "start", mode: "hands-free" },
      { type: "turn-start" },
      { type: "reply-sentence", text: `${SPOKEN_TABLE_NOTE} Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo.` },
    ]);
    const said = effects.filter((e) => e.type === "speak").map((e) => (e as { text: string }).text);
    expect(said).toEqual([`${SPOKEN_TABLE_NOTE} Alpha bravo charlie delta echo foxtrot golf hotel india`, REST_IN_THREAD]);
  });

  it("reads an ordinary long reply in full: the default limit is only a backstop", () => {
    let state = stepVoice(initialVoiceState(), { type: "start", mode: "hands-free" }).state;
    state = stepVoice(state, { type: "turn-start" }).state;
    const said: string[] = [];
    for (let i = 0; i < 40; i++) {
      const r = stepVoice(state, { type: "reply-sentence", text: `Sentence number ${i} of a fairly long spoken answer, about this long.` });
      state = r.state;
      said.push(...r.effects.filter((e) => e.type === "speak").map((e) => (e as { text: string }).text));
    }
    expect(said).toHaveLength(40);
    expect(said).not.toContain(REST_IN_THREAD);
  });
});
