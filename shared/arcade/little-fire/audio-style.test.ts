import { expect, it } from "vitest";
import { createGameOutbox, type GameToHostMsg } from "../bridge";
import { arcadeFx, DEFAULT_ARCADE_FX, parseArcadeFx, setArcadeFx } from "../pixel/fx-settings";
import { measureTones } from "../pixel/mastering";
import { cuePriority, soundTakes, TAKES } from "../pixel/sound";
import { effectKey, effectTakes, nativeEffectKeys } from "./audio-style";
import { FOES } from "./foes";
import { banks, clips } from "./effects.generated";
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
      expect(effectTakes(effectKey("step-gravel"))).toBe(soundTakes("step-gravel"));
    }
  } finally {
    setArcadeFx(previous);
  }
});

it("covers enemy movement, deaths and village work without changing warnings", () => {
  for (const [kind, foe] of Object.entries(FOES)) {
    expect(banks.has("amb-move-" + kind), kind).toBe(true);
    expect(banks.has(foe.ambientCall), kind).toBe(true);
    expect(banks.has(foe.tuning.deathCue), kind).toBe(true);
  }
  for (const role of ["smith", "keeper", "wayfarer", "peddler", "mystic", "nomad"]) {
    expect(banks.has("amb-work-" + role), role).toBe(true);
  }
  for (const hero of ["range", "melee", "magic", "keeper"]) {
    for (const reaction of ["effort", "pain", "alert"]) {
      expect(banks.has(`amb-${reaction}-${hero}`)).toBe(true);
    }
  }
  expect(FOES.skeleton.tuning.deathCue).not.toBe(FOES.imp.tuning.deathCue);
  expect([...banks.keys()].filter(name => name.endsWith("-tell"))).toEqual([]);
});

it("varies field recordings while leaving Original and unrelated wildlife alone", () => {
  for (const name of ["amb-bird-chirp", "amb-bird-trill", "amb-wind-gust", "amb-river-ripple", "amb-ember-pop", "amb-rain-roof", "amb-thunder"]) {
    const takes = effectTakes(effectKey(name, "recorded"));
    expect(new Set(takes.map(take => take[0].sample)).size, name).toBe(TAKES);
    expect(effectTakes(effectKey(name, "original"))).toBe(soundTakes(name));
  }
  expect(effectKey("amb-owl", "hybrid")).toBe("amb-owl");
});

it("covers cavern, water and winter sounds with three variations", () => {
  for (const name of ["step-snow", "step-water", "world-sluice", "water-drop-deep", "water-drop-light",
    "amb-wet-boot", "amb-cave-drip", "amb-cave-pebbles", "amb-cave-moan", "amb-cave-groan",
    "amb-crypt-settle", "amb-ice", "amb-snow-slip"]) {
    const takes = effectTakes(effectKey(name, "recorded"));
    expect(new Set(takes.map(take => take[0].sample)).size, name).toBe(TAKES);
  }
});

for (const [event, bank] of banks) {
  it(`matches the original loudness and peak ceiling for ${event} in both sample modes`, () => {
    const original = soundTakes(event);
    expect(original, event).toHaveLength(TAKES);
    const targets = original.map(take => measureTones(take).loudness);
    for (const style of ["recorded", "hybrid"] as const) {
      effectTakes(effectKey(event, style)).forEach((tones, i) => {
        const id = [event, style, i].join(" ");
        const start = style === "hybrid" ? original[i].length : 0;
        const layers = tones.slice(start);
        expect(layers, id).toHaveLength(bank[i].layers.length);
        expect(layers[0].at, id).toBe(0);
        expect(layers.every(t => t.wave === "sample" && t.sample && t.d > 0), id).toBe(true);
        const { loudness, peak } = measureTones(tones);
        expect(peak, id).toBeLessThan(.892);
        expect(Math.abs(loudness - targets[i]), id).toBeLessThan(1);
      });
    }
  });
}

it("keeps native buffer keys and priorities aligned with positional cues and stingers", () => {
  const previous = arcadeFx();
  try {
    setArcadeFx({ audioStyle: "hybrid" });
    const event = "impact-magic";
    const { effectKeys, priorities } = nativeEffectKeys([
      { event, take: 2, x: 1, y: 3, gain: 0.8, pan: -0.3, muffle: 0 },
      "sting-level",
      "chop",
    ]);
    expect(effectKeys[0]).toBe(effectKey(event) + "#2");
    expect(effectKeys[1]).toBe("sting-level");
    expect(effectKeys[2].split("#")[0]).toBe("chop~hybrid");
    expect(priorities).toEqual([event, "sting-level", "chop"].map(e => cuePriority(e)));
  } finally {
    setArcadeFx(previous);
  }
});

it("pins the baked bank stats so a stale regeneration is noticed", () => {
  // Baked from CC0 sources outside the repo (scripts/bake-fire-effects.ts):
  // every bank renders all TAKES takes, and the clip table holds exactly the
  // files the banks reference. Re-bake after adding cues, then update the count.
  expect(banks.size).toBe(154);
  const referenced = new Set<string>();
  for (const [event, takes] of banks) {
    expect(takes, event).toHaveLength(TAKES);
    for (const take of takes) for (const layer of take.layers) {
      expect(clips[layer.file], layer.file).toBeTypeOf("string");
      referenced.add(layer.file);
    }
  }
  expect(Object.keys(clips).filter(file => !referenced.has(file))).toEqual([]);
});
