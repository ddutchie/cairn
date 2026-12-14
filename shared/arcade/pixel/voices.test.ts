import { describe, expect, it } from "vitest";
import { SOUNDS } from "./sound";
import { babblePlan, VOICES, voiceSounds } from "./voices";

describe("babble voices", () => {
  it("babbles a line as one syllable per vowel group, with pauses between words", () => {
    expect(babblePlan("GOOD TIMBER!")).toEqual(["o", "pause", "i", "e"]);
    expect(babblePlan("BRR, SHH")).toEqual(["u", "pause", "u"]);
    expect(babblePlan("why")).toEqual(["i"]);
    expect(babblePlan("").length).toBe(0);
  });

  it("caps a long line so it doesn't drone", () => {
    const plan = babblePlan("BRING THE WOOD FOR THE RELIC — NO UPKEEP, ONE CLEAN TRADE, SAFE TRAILS BACK HOME AGAIN", 10);
    expect(plan.filter(s => s !== "pause")).toHaveLength(10);
  });

  it("gives every voice five vowels and five reactions, inside the effect limits", () => {
    const sounds = voiceSounds();
    expect(Object.keys(sounds)).toHaveLength(Object.keys(VOICES).length * 10);
    for (const [name, tones] of Object.entries(sounds)) {
      expect(SOUNDS[name], name).toEqual(tones);
      for (const t of tones) {
        expect(t.at + t.d, name).toBeLessThanOrEqual(1);
        expect(t.v, name).toBeLessThanOrEqual(0.5);
      }
    }
    // A smith speaks lower than a mystic.
    expect(sounds["voice-smith-a"][0].f).toBeLessThan(sounds["voice-mystic-a"][0].f);
  });
});
