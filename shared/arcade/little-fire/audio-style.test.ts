import { expect, it } from "vitest";
import { createGameOutbox, type GameToHostMsg } from "../bridge";
import { arcadeFx, DEFAULT_ARCADE_FX, parseArcadeFx, setArcadeFx } from "../pixel/fx-settings";
import { measureTones } from "../pixel/mastering";
import { soundTakes, TAKES } from "../pixel/sound";
import { effectKey, effectTakes } from "./audio-style";
import { banks } from "./kenney.generated";
import { LittleFireSim } from "./sim";
import { graphicsSettingsRows } from "./systems/settings";

it("defaults old and invalid saves to Hybrid and switches live through all three banks", () => {
  expect(parseArcadeFx({}).audioStyle).toBe("hybrid");
  expect(parseArcadeFx({ audioStyle: "bad" }).audioStyle).toBe("hybrid");
  const previous = arcadeFx();
  const sim = new LittleFireSim({ width: 480, height: 270, standalone: true });
  const messages: GameToHostMsg[] = [];
  const box = createGameOutbox(sim, 0, msg => messages.push(msg), "little-fire");
  const row = graphicsSettingsRows().find(row => row.id === "audioStyle")!;
  try {
    setArcadeFx(DEFAULT_ARCADE_FX);
    box.afterSteps(arcadeFx(), true);
    const first = effectTakes(effectKey("chop"));
    for (const style of ["original", "recorded", "hybrid"]) {
      messages.length = 0;
      const fx = setArcadeFx(row.step(arcadeFx(), 1));
      expect(parseArcadeFx(JSON.stringify(fx)).audioStyle).toBe(style);
      box.afterSteps(fx, false);
      expect(messages).toContainEqual({ type: "fxPatch", patch: { audioStyle: style } });
      const takes = effectTakes(effectKey("chop"));
      if (style === "original") expect(takes).toBe(soundTakes("chop"));
      if (style === "recorded") expect(takes[0][0].wave).toBe("sample");
      if (style === "hybrid") expect(takes).toBe(first);
      expect(effectTakes(effectKey("step-water"))).toBe(soundTakes("step-water"));
    }
  } finally {
    setArcadeFx(previous);
  }
});

it("keeps every recorded and hybrid take near its original loudness and below the peak ceiling", () => {
  expect(banks.has("step-snow")).toBe(true);
  for (const event of banks.keys()) {
    const original = soundTakes(event);
    expect(original, event).toHaveLength(TAKES);
    for (const style of ["recorded", "hybrid"] as const) {
      effectTakes(effectKey(event, style)).forEach((tones, i) => {
        const id = [event, style, i].join(" ");
        expect(tones[tones.length - 1].wave, id).toBe("sample");
        expect(tones, id).toHaveLength(style === "hybrid" ? original[i].length + 1 : 1);
        const { loudness, peak } = measureTones(tones);
        expect(peak, id).toBeLessThan(.892);
        expect(Math.abs(loudness - measureTones(original[i]).loudness), id).toBeLessThan(1);
      });
    }
  }
});
