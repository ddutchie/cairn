import { describe, expect, it } from "vitest";
import { mulberry32 } from "../pixel/terrain";
import { SOUNDS } from "../pixel/sound";
import { nextAmbientCall, soundscapePool, type SoundscapeContext } from "./soundscape";

const open = (more: Partial<SoundscapeContext> = {}): SoundscapeContext => ({ space: "open", phase: "day", weather: "clear", wooded: false, ...more });
const names = (ctx: SoundscapeContext) => soundscapePool(ctx).map(([name]) => name);

describe("Little Fire soundscape", () => {
  it("fits the calls to the time, weather and place", () => {
    expect(names(open())).toContain("amb-bird-chirp");
    expect(names(open())).not.toContain("amb-owl");
    expect(names(open({ wooded: true }))).toContain("amb-woodpecker");
    expect(names(open({ phase: "dusk" }))).toContain("amb-evening-song");
    expect(names(open({ phase: "night" }))).toEqual(expect.arrayContaining(["amb-owl", "amb-howl"]));
    expect(names(open({ phase: "night" }))).not.toContain("amb-bird-chirp");
    // No birds in a squall, but thunder.
    expect(names(open({ weather: "squall" }))).not.toContain("amb-bird-chirp");
    expect(names(open({ weather: "squall" }))).toContain("amb-thunder");
    expect(names(open({ space: "cave" }))).toEqual(["amb-cave-pebbles", "amb-cave-groan", "amb-cave-moan"]);
    expect(names(open({ space: "crypt" }))).toContain("amb-crypt-settle");
  });

  it("only picks calls that have a sound, spaced 3–11 seconds apart and placed in hearing range", () => {
    const rand = mulberry32(7);
    for (const ctx of [open(), open({ phase: "night", wooded: true }), open({ weather: "squall" }), open({ space: "crypt" })]) {
      for (let i = 0; i < 50; i++) {
        const pick = nextAmbientCall(ctx, rand);
        expect(pick.call && SOUNDS[pick.call], pick.call).toBeTruthy();
        expect(pick.wait).toBeGreaterThanOrEqual(180);
        expect(pick.wait).toBeLessThanOrEqual(660);
        expect(pick.distance).toBeGreaterThanOrEqual(70);
        expect(pick.distance).toBeLessThan(240);
      }
    }
  });
});
