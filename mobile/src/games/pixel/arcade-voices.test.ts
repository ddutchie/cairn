import { describe, expect, it, vi } from "vitest";
import { ArcadeVoices } from "./arcade-voices";

function makePlayer() {
  let listener: ((status: { didJustFinish: boolean }) => void) | undefined;
  let finishRewind!: () => void;
  return {
    play: vi.fn(),
    pause: vi.fn(),
    seekTo: vi.fn(() => new Promise<void>((resolve) => { finishRewind = resolve; })),
    replace: vi.fn(),
    remove: vi.fn(),
    release: vi.fn(),
    addListener: vi.fn((_event, callback: typeof listener) => {
      listener = callback;
      return { remove: () => { listener = undefined; } };
    }),
    finish: () => listener?.({ didJustFinish: true }),
    finishRewind: () => finishRewind(),
  };
}

type FakePlayer = ReturnType<typeof makePlayer>;

/** A pool whose players are handed out in order; `create` records each one made. */
function makeCreate(...players: FakePlayer[]) {
  return vi.fn((_source: string) => players.shift()!);
}

describe("ArcadeVoices", () => {
  it("plays overlapping cues without replaying a voice that is still rewinding", async () => {
    const first = makePlayer();
    const second = makePlayer();
    const create = makeCreate(first, second);
    const mixer = new ArcadeVoices(create, 3);
    expect(mixer.play("chop", () => "chop.wav")).toBe(true);
    first.finish();
    expect(first.seekTo).toHaveBeenCalledWith(0, 0, 0);
    expect(mixer.play("chop", () => "chop.wav")).toBe(true);
    expect(first.play).toHaveBeenCalledTimes(1);
    expect(second.play).toHaveBeenCalledTimes(1);

    first.finishRewind();
    await Promise.resolve();
    expect(mixer.play("chop", () => "chop.wav")).toBe(true);
    expect(create).toHaveBeenCalledTimes(2);
    expect(first.play).toHaveBeenCalledTimes(2);
  });

  it("leaves active voices alone at the cap and reuses an idle player for a new cue", async () => {
    const player = makePlayer();
    const create = makeCreate(player);
    const mixer = new ArcadeVoices(create, 1);
    mixer.play("chop", () => "chop.wav");
    expect(mixer.play("fire-magic", () => "magic.wav")).toBe(false);
    expect(player.replace).not.toHaveBeenCalled();

    player.finish();
    player.finishRewind();
    await Promise.resolve();
    expect(mixer.play("fire-magic", () => "magic.wav")).toBe(true);
    expect(player.replace).toHaveBeenCalledWith("magic.wav");
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenCalledOnce();
  });

  it("never makes more players than the cap, however many cues differ", async () => {
    const players = [makePlayer(), makePlayer()];
    const create = makeCreate(...players);
    const mixer = new ArcadeVoices(create, 2);
    for (let i = 0; i < 200; i++) {
      expect(mixer.play(`cue-${i}`, () => `${i}.wav`)).toBe(true);
      for (const p of players) p.finish();
      for (const p of players) if (p.seekTo.mock.calls.length) p.finishRewind();
      await Promise.resolve();
    }
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("makes room for an attack warning by interrupting an incidental cue", () => {
    const player = makePlayer();
    const mixer = new ArcadeVoices(makeCreate(player), 1);
    mixer.play("step-stone", () => "step.wav", undefined, 0);
    expect(mixer.play("foe-titan-tell", () => "tell.wav", undefined, 2)).toBe(true);
    expect(player.pause).toHaveBeenCalled();
    expect(player.replace).toHaveBeenCalledWith("tell.wav");
  });

  it("ignores the old sound's rewind after its player is reused", async () => {
    const player = makePlayer();
    const mixer = new ArcadeVoices(makeCreate(player), 1);
    mixer.play("step-stone", () => "step.wav", undefined, 0);
    player.finish();
    mixer.play("foe-titan-tell", () => "tell.wav", undefined, 2);
    player.finishRewind();
    await Promise.resolve();
    // Still playing the warning, so it must not be treated as ready.
    expect(mixer.play("foe-titan-tell", () => "tell.wav", undefined, 2)).toBe(false);
  });

  it("releases players when the game stops, even with a rewind pending", async () => {
    const old = makePlayer();
    const fresh = makePlayer();
    const mixer = new ArcadeVoices(makeCreate(old, fresh), 1);
    mixer.play("chop", () => "chop.wav");
    old.finish();
    mixer.clear();
    old.finishRewind();
    await Promise.resolve();
    expect(mixer.play("chop", () => "chop.wav")).toBe(true);
    expect(old.play).toHaveBeenCalledOnce();
    expect(old.remove).toHaveBeenCalledOnce();
    expect(old.release).toHaveBeenCalledOnce();
    expect(fresh.play).toHaveBeenCalledOnce();
  });
});
