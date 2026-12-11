import { describe, expect, it } from "vitest";
import { initialVoiceState, stepVoice, type VoiceEffect, type VoiceEvent, type VoiceState } from "./session-machine";
import { REST_IN_THREAD } from "./context";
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
    ]);
    expect(effects.some((e) => e.type === "stop-playback")).toBe(true);
    expect(effects.some((e) => e.type === "abort-turn")).toBe(false);
    expect(effects.filter((e) => e.type === "speak")).toHaveLength(1);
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

  it("queues speech said during a turn as the next prompt", () => {
    const { effects } = run([
      { type: "start", mode: "push-to-talk" },
      { type: "turn-start" },
      { type: "transcript", text: "Also add milk" },
    ]);
    expect(effects).toContainEqual({ type: "prompt", text: "Also add milk" });
  });
});
