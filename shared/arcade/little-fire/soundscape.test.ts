import { describe, expect, it } from "vitest";
import { FOES } from "./foes";
import { showcaseFoe, stageMove } from "./foes/showcase";
import { LittleFireSim } from "./sim";
import { SoundSystem } from "./systems/soundscape";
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
    expect(names(open({ space: "cave" }))).toEqual(["amb-cave-pebbles", "amb-cave-drip", "amb-cave-groan", "amb-cave-moan"]);
    expect(names(open({ space: "crypt" }))).toContain("amb-crypt-settle");
  });

  it("varies calls without introducing leaves in snow or underground", () => {
    const woods = open({ wooded: true });
    expect(names(woods)).toContain("amb-leaves");
    expect(names({ ...woods, weather: "snow" })).not.toContain("amb-leaves");
    expect(names({ ...woods, space: "cave" })).not.toContain("amb-leaves");
    expect(nextAmbientCall(woods, () => 0, "amb-bird-chirp").call).toBe("amb-bird-trill");
    expect(nextAmbientCall(open({ weather: "blizzard" }), () => 0, "amb-wind-gust").call).toBe("amb-wind-gust");
  });

  it("keeps nearby surface accents out of storms and caves", () => {
    const near = open({ nearHearth: true, nearRiver: true });
    for (const cue of ["amb-ember-pop", "amb-river-ripple"]) {
      expect(names(near)).toContain(cue);
      expect(names(open())).not.toContain(cue);
      expect(names({ ...near, weather: "storm" })).not.toContain(cue);
      expect(names({ ...near, space: "cave" })).not.toContain(cue);
    }
  });

  it("anchors pops and ripples to their sources and leaves low fuel to the warning", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    const fire = { ...sim.fire, lit: true, fuel: sim.fire.maxFuel };
    const ctx = { ...sim["ctx"], fire, hero: { ...sim.hero, x: fire.x + 50, y: fire.y },
      animT: 300, state: "play" as const, phase: "day" as const, weather: "clear" as const,
      enemies: [], rocks: [], soundRand: () => 0.99, riverCenterY: () => fire.y + 200 };
    const play = () => {
      const audio = new SoundSystem(ctx);
      audio.stepSoundscape();
      return audio.soundCues[0];
    };
    expect(play()).toMatchObject({ event: "amb-ember-pop", x: fire.x, y: fire.y });
    fire.fuel = 1;
    expect(play().event).not.toBe("amb-ember-pop");
    ctx.riverCenterY = () => fire.y + 30;
    expect(play()).toMatchObject({ event: "amb-river-ripple", y: fire.y + 30 });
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

describe("enemy voices", () => {
  it("gives every kind its own playable ambient cue", () => {
    const calls = Object.values(FOES).map(def => def.ambientCall);
    expect(new Set(calls).size).toBe(calls.length);
    for (const call of calls) expect(SOUNDS[call]?.length).toBeGreaterThan(0);
  });

  it("varies nearby voices and pauses the pack through an attack", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("melee");
    const imp = showcaseFoe("imp"), brute = showcaseFoe("brute");
    stageMove(imp, null, 0);
    stageMove(brute, null, 0);
    imp.x = -35;
    brute.x = 49;
    const ctx = { ...sim["ctx"], hero: { ...sim.hero, x: 0, y: 0 }, rocks: [],
      enemies: [imp, brute], state: "play" as const, animT: 0 };
    const audio = new SoundSystem(ctx);
    const next = () => {
      ctx.animT = audio.nextEnemyCall;
      audio.stepEnemyCall();
      return audio.soundCues.splice(0);
    };
    expect(next()).toMatchObject([{ event: FOES.imp.ambientCall, x: -35 }]);
    expect(next()).toMatchObject([{ event: FOES.brute.ambientCall, x: 49 }]);
    brute.windup = 5;
    expect(next()).toEqual([]);
    brute.windup = 0;
    brute.struck = 3;
    expect(next()).toEqual([]);
    brute.struck = 0;
    brute.dormant = 1;
    expect(next()).toHaveLength(1);
    expect(next()).toHaveLength(1);
    expect(audio.nextEnemyCall - ctx.animT).toBeGreaterThanOrEqual(210);
  });
});

it("cycles native idle takes per voice and makes room for threats in a blizzard", () => {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  sim.startGame("range");
  sim.weather = "blizzard";
  sim.enemies = [];
  const calmWeather = sim.ambience.blizzard!;
  const titan = sim.spawnBoss();
  Object.assign(titan, { x: sim.hero.x + 40, y: sim.hero.y });
  expect(sim.ambience.blizzard!).toBeLessThan(calmWeather);
  const audio = sim["soundSystem"];
  audio.soundCues.length = 0;
  for (let i = 0; i < 4; i++) audio.soundAt(FOES.titan.ambientCall, titan);
  expect(audio.soundCues.map(c => c.take)).toEqual([0, 1, 2, 0]);
  Object.assign(titan.brain!, { chargeTimer: 10 });
  audio.stepEnemyCall();
  expect(audio.soundCues).toHaveLength(4);
});
