import { describe, expect, it } from "vitest";
import { integratedLoudness, peakLinear } from "../pixel/loudness";
import { renderAmbienceStereo } from "../pixel/ambience";
import { MUSIC_META, MUSIC_STINGERS, MUSIC_TRACKS, renderInstrumentDemo, renderMusicStinger, renderMusicTrack } from "./music";
import { computeMusicLevels, isMusicStinger, MusicDuck, MusicMix, SUPERSEDED_BY_STINGER, type MusicDirectorInput } from "./systems/music";

const baseInput = (over: Partial<MusicDirectorInput> = {}): MusicDirectorInput => ({
  state: "play",
  phase: "day",
  act: 1,
  cozyMode: false,
  inCave: false,
  space: "open",
  afterlife: false,
  danger: 0,
  bossActive: false,
  bossEnraged: false,
  winter: false,
  ...over,
});

describe("Little Fire Nordic music & stereo soundscapes", () => {
  it("maps game states to expected adaptive Nordic music layers", () => {
    expect(computeMusicLevels(baseInput({ state: "title" }))).toHaveProperty("title");
    expect(computeMusicLevels(baseInput({ state: "title", afterlife: true }))).toHaveProperty("title-valhalla");
    expect(computeMusicLevels(baseInput({ cozyMode: true }))).toHaveProperty("cozy");
    expect(computeMusicLevels(baseInput({ act: 2 }))).toHaveProperty("day-ruins");
    expect(computeMusicLevels(baseInput({ act: 4, winter: true }))).toHaveProperty("day-winter");
    expect(computeMusicLevels(baseInput({ phase: "dusk" }))).toHaveProperty("dusk");

    const nightQuiet = computeMusicLevels(baseInput({ phase: "night", danger: 0 }));
    expect(nightQuiet["night-base"]).toBeGreaterThan(0.5);
    expect(nightQuiet["night-combat"]).toBeUndefined();

    const nightRaid = computeMusicLevels(baseInput({ phase: "night", danger: 4.5 }));
    expect(nightRaid["night-base"]).toBeLessThan(nightQuiet["night-base"]!);
    expect(nightRaid["night-base"]).toBeGreaterThan(0.4);
    expect(nightRaid["night-combat"]).toBeGreaterThan(0.35);
    expect(Math.hypot(nightRaid["night-base"]!, nightRaid["night-combat"]!)).toBeLessThan(0.7);

    const boss = computeMusicLevels(baseInput({ bossActive: true, bossEnraged: true }));
    const solo = computeMusicLevels(baseInput({ bossActive: true }));
    expect(boss.boss).toBeGreaterThan(0.4);
    expect(Math.hypot(boss.boss!, boss["boss-enraged"]!)).toBeCloseTo(solo.boss!, 1);
    expect(boss["boss-enraged"]).toBeGreaterThan(0.3);

    expect(computeMusicLevels(baseInput({ inVillage: true }))).toHaveProperty("village");
    expect(computeMusicLevels(baseInput({ inCave: true, space: "cave" }))).toHaveProperty("cave");
    expect(computeMusicLevels(baseInput({ inCave: true, space: "cave", caveSanctuary: true }))).toHaveProperty("cave-sanctuary");
    expect(computeMusicLevels(baseInput({ inCave: true, space: "crypt" }))).toHaveProperty("crypt");
    expect(computeMusicLevels(baseInput({ inCave: true, space: "chamber" }))).toHaveProperty("cave-sanctuary");
    expect(computeMusicLevels(baseInput({ afterlife: true }))).toHaveProperty("valhalla");
  });

  it("renders every Nordic track within LUFS target and below peak ceiling", () => {
    // Render at 22050 Hz in test for speed while verifying loudness, stereo width, and non-clipping.
    for (const id of MUSIC_TRACKS) {
      const pcm = renderMusicTrack(id, 22050);
      expect(pcm.left.length).toBeGreaterThan(22050);
      expect(pcm.right.length).toBe(pcm.left.length);
      const peak = Math.max(peakLinear(pcm.left), peakLinear(pcm.right));
      expect(peak).toBeGreaterThan(0.03);
      expect(peak).toBeLessThanOrEqual(0.85);
      const mono = new Float32Array(pcm.left.length);
      for (let i = 0; i < mono.length; i++) mono[i] = (pcm.left[i] + pcm.right[i]) * 0.5;
      const lufs = integratedLoudness(mono, pcm.rate);
      expect(Math.abs(lufs - MUSIC_META[id].targetLufs)).toBeLessThan(2.5);
    }
  }, 30_000);

  it("renders every stinger, instrument demo, and new stereo soundscape cleanly", () => {
    for (const id of MUSIC_STINGERS) {
      const pcm = renderMusicStinger(id, 22050);
      const peak = Math.max(peakLinear(pcm.left), peakLinear(pcm.right));
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThanOrEqual(0.9);
    }
    const demo = renderInstrumentDemo("kraviklyra", 22050);
    expect(peakLinear(demo.left)).toBeGreaterThan(0.05);

    for (const layer of ["blizzard", "snow", "mist", "ash", "marsh", "valhalla"] as const) {
      const bed = renderAmbienceStereo(layer, 2, 22050);
      expect(bed.left.length).toBe(44100);
      expect(peakLinear(bed.left)).toBeGreaterThan(0.05);
      expect(peakLinear(bed.right)).toBeGreaterThan(0.05);
      // Stereo channels must be decorrelated (not identical mono copies).
      let diff = 0;
      for (let i = 0; i < 2000; i++) diff += Math.abs(bed.left[i] - bed.right[i]);
      expect(diff).toBeGreaterThan(1);
    }
  });

  it("damps MusicMix smoothly and silences when muted", () => {
    const mix = new MusicMix();
    mix.step({ title: 0.9 }, false, 0.2);
    expect(mix.cur.title).toBeGreaterThan(0);
    for (let i = 0; i < 60; i++) mix.step({ title: 0.9 }, false, 0.1);
    expect(mix.cur.title).toBeGreaterThan(0.85);
    for (let i = 0; i < 120; i++) mix.step({ title: 0.9 }, true, 0.1);
    expect(mix.cur.title).toBe(0);
  });
});

describe("stingers", () => {
  it("tells music stingers from sound-effect stingers", () => {
    expect(isMusicStinger("sting-act")).toBe(true);
    expect(isMusicStinger("sting-gameover")).toBe(true);
    expect(isMusicStinger("sting-dawn")).toBe(false);
    expect(isMusicStinger("win")).toBe(false);
    expect(SUPERSEDED_BY_STINGER.has("over")).toBe(true);
  });

  it("ducks the loops quickly under a stinger and recovers slowly after", () => {
    const duck = new MusicDuck();
    duck.trigger(0, 3);
    let t = 0;
    for (; t < 500; t += 50) duck.step(t, 0.05);
    expect(duck.level).toBeLessThan(0.3);
    for (; t < 3000; t += 50) duck.step(t, 0.05);
    expect(duck.level).toBeGreaterThan(0.5);
    expect(duck.level).toBeLessThan(1);
    for (; t < 8000; t += 50) duck.step(t, 0.05);
    expect(duck.level).toBeGreaterThan(0.99);
  });
});
