import { describe, expect, it } from "vitest";
import { withStingers, type MusicPlayer } from "./music";

const player = (plays: boolean) => ({ stinger: () => plays }) as unknown as MusicPlayer;

describe("withStingers", () => {
  it("moves the events out of the sim's queue when a stinger replaces a cue", () => {
    const queue: unknown[] = ["over", "sting-gameover", "step"];
    const rest = withStingers(player(true), queue, false);
    expect(rest).toEqual(["sting-gameover", "step"]);
    // Left full, the queue would ask for the same stinger again on the next step.
    expect(queue).toEqual([]);
  });

  it("hands back the queue itself when no stinger played", () => {
    const queue: unknown[] = ["over", "sting-gameover"];
    expect(withStingers(player(false), queue, false)).toBe(queue);
    expect(queue).toHaveLength(2);
  });
});
