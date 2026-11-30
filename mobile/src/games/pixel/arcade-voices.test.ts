import { describe, expect, it, vi } from "vitest";
import { ArcadeVoices } from "./arcade-voices";

function makePlayer() {
  let listener: ((status: { didJustFinish: boolean }) => void) | undefined;
  let finishRewind!: () => void;
  return {
    play: vi.fn(),
    seekTo: vi.fn(() => new Promise<void>((resolve) => { finishRewind = resolve; })),
    remove: vi.fn(),
    addListener: vi.fn((_event, callback: typeof listener) => {
      listener = callback;
      return { remove: () => { listener = undefined; } };
    }),
    finish: () => listener?.({ didJustFinish: true }),
    finishRewind: () => finishRewind(),
  };
}

describe("ArcadeVoices", () => {
  it("plays overlapping cues without replaying a voice that is still rewinding", async () => {
    const mixer = new ArcadeVoices(3);
    const first = makePlayer();
    const second = makePlayer();
    const create = vi.fn().mockReturnValueOnce(first).mockReturnValueOnce(second);
    expect(mixer.play("chop", create)).toBe(true);
    first.finish();
    expect(first.seekTo).toHaveBeenCalledWith(0, 0, 0);
    expect(mixer.play("chop", create)).toBe(true);
    expect(first.play).toHaveBeenCalledTimes(1);
    expect(second.play).toHaveBeenCalledTimes(1);

    first.finishRewind();
    await Promise.resolve();
    expect(mixer.play("chop", create)).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    expect(first.play).toHaveBeenCalledTimes(2);
  });

  it("leaves active voices alone at the cap and evicts an idle voice for a new cue", async () => {
    const mixer = new ArcadeVoices(1);
    const chop = makePlayer();
    const cast = makePlayer();
    const createCast = vi.fn(() => cast);
    mixer.play("chop", () => chop);
    expect(mixer.play("fire-magic", createCast)).toBe(false);
    expect(createCast).not.toHaveBeenCalled();
    expect(chop.remove).not.toHaveBeenCalled();

    chop.finish();
    chop.finishRewind();
    await Promise.resolve();
    expect(mixer.play("fire-magic", createCast)).toBe(true);
    expect(chop.remove).toHaveBeenCalledOnce();
    expect(cast.play).toHaveBeenCalledOnce();
  });

  it("makes room for an attack warning by interrupting an incidental cue", () => {
    const mixer = new ArcadeVoices(1);
    const step = makePlayer();
    const warning = makePlayer();
    mixer.play("step-stone", () => step, undefined, 0);
    expect(mixer.play("foe-titan-tell", () => warning, undefined, 2)).toBe(true);
    expect(step.remove).toHaveBeenCalledOnce();
    expect(warning.play).toHaveBeenCalledOnce();
  });

  it("clears a pending rewind when the game stops", async () => {
    const mixer = new ArcadeVoices(1);
    const old = makePlayer();
    const fresh = makePlayer();
    mixer.play("chop", () => old);
    old.finish();
    mixer.clear();
    old.finishRewind();
    await Promise.resolve();
    expect(mixer.play("chop", () => fresh)).toBe(true);
    expect(old.play).toHaveBeenCalledOnce();
    expect(old.remove).toHaveBeenCalledOnce();
    expect(fresh.play).toHaveBeenCalledOnce();
  });
});
