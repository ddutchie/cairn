import { describe, expect, it } from "vitest";
import { CAVE_TILE, caveTileKey } from "./cave";
import { bucketCaveScenery } from "./cave-scenery";
import { FOES } from "./foes";
import { showcaseFoe, stageMove } from "./foes/showcase";
import { LittleFireSim, type Enemy } from "./sim";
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

  it("substitutes ice at snowy riverbanks without adding ice away from water", () => {
    for (const weather of ["snow", "blizzard"] as const) {
      const river = open({ weather, nearRiver: true });
      expect(names(river)).toContain("amb-ice");
      expect(names(river)).not.toContain("amb-river-ripple");
      expect(names(open({ weather }))).not.toContain("amb-ice");
      expect(names({ ...river, space: "cave" })).not.toContain("amb-ice");
    }
  });

  it("keeps water audible underneath the same wooden cave deck", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    const { x, y, z } = sim.hero;
    const deck = { x, y, z: z + 24, base: z + 24 };
    const world = { ...cave.world, decks: new Map([[caveTileKey(x, y), deck]]) };
    const scenery = { ...cave.scenery, water: bucketCaveScenery([{ ...sim.hero }]) };
    const hero = { ...sim.hero };
    const audio = new SoundSystem({ ...sim["ctx"], hero, cave: { ...cave, world, scenery } });
    audio.stepSound();
    hero.z = deck.z;
    audio.stepSound();
    expect(audio.soundCues.map(c => c.event).filter(e => e.startsWith("step-"))).toEqual(["step-water", "step-wood"]);
  });

  it("places cavern drips at the nearest wet cell and skips a drained lake", () => {
    const sim = new LittleFireSim({ width: 233, height: 320 });
    sim.startGame("range");
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    const cave = sim.cave!;
    const { x, y } = sim.hero;
    const near = { x: x + CAVE_TILE, y };
    const far = { x: x + 2 * CAVE_TILE, y };
    const lakeCells = new Set([caveTileKey(near.x, y)]);
    const sluice = { ...cave.sluice, drained: false, lakeCells };
    const scenery = { ...cave.scenery, water: bucketCaveScenery([far, near]) };
    const ctx = { ...sim["ctx"], cave: { ...cave, index: 0, scenery, sluice }, hero: sim.hero,
      animT: 300, state: "play" as const, enemies: [], soundRand: () => .45 };
    const drip = () => {
      const sound = new SoundSystem(ctx);
      sound.stepSoundscape();
      return sound.soundCues.find(cue => cue.event === "amb-cave-drip");
    };
    expect(drip()).toMatchObject(near);
    sluice.drained = true;
    expect(drip()).toMatchObject(far);
    lakeCells.add(caveTileKey(far.x, y));
    expect(drip()).toBeUndefined();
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

describe("physical sound details", () => {
  function fixture() {
    const sim = new LittleFireSim({ width: 480, height: 270 });
    sim.startGame("keeper");
    const ctx = { ...sim["ctx"], animT: 0, state: "play" as const, phase: "day" as const,
      hero: { ...sim.hero, x: 0, y: 0 }, enemies: [] as Enemy[],
      armor: "hearthplate" as const, soundRand: () => .95, isWater: () => false,
      weather: "clear" as const, rocks: [], village: null, rimNomad: null };
    const audio = new SoundSystem(ctx);
    audio.resetRun();
    return { ctx, audio, drain: () => audio.soundCues.splice(0).map(c => c.event) };
  }

  it("answers a distant call once, then leaves room for a fresh warning", () => {
    const { ctx, audio, drain } = fixture();
    const imp = showcaseFoe("imp");
    stageMove(imp, null, 0);
    Object.assign(imp, { x: 196, y: 0 });
    ctx.enemies.push(imp);
    audio.stepEnemyCall();
    expect(audio.soundCues[0].gain).toBeLessThan(.4);
    expect(drain()).toEqual([FOES.imp.ambientCall]);
    ctx.animT = 54;
    audio.stepSoundscape();
    expect(drain()).toEqual(["amb-alert-keeper"]);
    ctx.animT = audio.nextEnemyCall;
    audio.stepEnemyCall();
    ctx.animT += 54;
    audio.stepSoundscape();
    expect(drain()).not.toContain("amb-alert-keeper");

    ctx.animT = 1200;
    audio.stepEnemyCall();
    expect(drain()).toContain(FOES.imp.ambientCall);
    audio.soundAt("foe-melee-tell", imp);
    ctx.animT += 54;
    audio.stepSoundscape();
    expect(drain()).not.toContain("amb-alert-keeper");
  });

  it("reacts to surviving damage without repeating on held events, rapid hits or a lethal hit", () => {
    const { ctx, audio, drain } = fixture();
    ctx.events.push("hero-hurt");
    ctx.hero.hp--;
    audio.stepSoundscape();
    expect(drain()).toEqual(["amb-pain-keeper"]);
    ctx.animT = 65;
    ctx.hero.hp--;
    audio.stepSoundscape();
    expect(drain()).toEqual([]);
    ctx.animT = 110;
    audio.stepSoundscape();
    expect(drain()).toEqual([]);
    ctx.hero.hp = 0;
    audio.stepSoundscape();
    expect(drain()).toEqual([]);
  });

  it("switches from gear to planks immediately and spaces out creaks", () => {
    const { ctx, audio, drain } = fixture();
    audio.stepSound();
    drain();
    ctx.bridgeDeckAt = () => ({ onBridge: true, z: 4 });
    ctx.isWater = () => true;
    ctx.animT = 11;
    audio.stepSound();
    ctx.animT = 22;
    audio.stepSound();
    expect(drain()).toEqual(["step-wood", "amb-bridge", "step-wood"]);
  });

  it("layers equipment sparingly and carries water onto the bank", () => {
    const { ctx, audio, drain } = fixture();
    audio.stepSound();
    audio.stepSound();
    expect(drain().filter(e => e === "amb-gear-hearthplate")).toHaveLength(1);
    ctx.animT = 36;
    ctx.isWater = () => true;
    audio.stepSound();
    expect(drain()).toEqual(["step-water"]);
    ctx.animT = 45;
    ctx.isWater = () => false;
    audio.stepSound();
    expect(drain()).toContain("amb-wet-boot");
    ctx.animT = 120;
    audio.stepSound();
    expect(drain()).not.toContain("amb-wet-boot");
  });

  it("leaves space for warnings and limits injury and exertion bursts", () => {
    const { audio, ctx, drain } = fixture();
    for (let i = 0; i < 8; i++) {
      audio.exert();
      audio.soundAt("amb-wound-bone", ctx.hero);
    }
    expect(drain()).toEqual(["amb-effort-keeper", "amb-wound-bone"]);
    ctx.animT = 60;
    const wind = audio.ambience.wind!;
    audio.soundAt("foe-melee-tell", ctx.hero);
    audio.soundAt("amb-wound-heavy", ctx.hero);
    audio.stepSound();
    expect(audio.ambience.wind!).toBeLessThan(wind);
    expect(drain().filter(e => !e.startsWith("step-"))).toEqual(["foe-melee-tell"]);
  });

  it("picks only the closest moving foe and ignores stationary and dormant foes", () => {
    const { ctx, audio, drain } = fixture();
    const foes = [showcaseFoe("skeleton"), showcaseFoe("imp"), showcaseFoe("brute")];
    foes.forEach((e, i) => {
      stageMove(e, null, 0);
      e.x = 10 + i * 25;
      e.y = 0;
    });
    ctx.enemies.push(...foes);
    audio.stepSoundscape();
    ctx.animT = 12;
    audio.stepSoundscape();
    expect(drain()).toEqual([]);
    foes[0].dormant = 1;
    for (const e of foes) e.x += 5;
    ctx.animT = 24;
    audio.stepSoundscape();
    expect(drain()).toEqual(["amb-move-imp"]);
  });

  it("places work at the camp and keeps it quiet during speech or danger", () => {
    const { ctx, audio, drain } = fixture();
    const smith = { ...ctx.npcs[0], id: "smith" as const, x: 27, y: 0, sayTimer: 0 };
    ctx.npcs = [smith];
    ctx.animT = 180;
    audio.stepSoundscape();
    expect(audio.soundCues[0]).toMatchObject({ event: "amb-work-smith", x: 27 });
    drain();
    ctx.animT = 800;
    smith.sayTimer = 50;
    audio.stepSoundscape();
    expect(drain()).not.toContain("amb-work-smith");
    ctx.animT = 900;
    smith.sayTimer = 0;
    ctx.enemies.push(Object.assign(showcaseFoe("imp"), { x: 8, y: 0 }));
    audio.stepSoundscape();
    expect(drain()).not.toContain("amb-work-smith");
  });
});

it("reserves queue space and admits an attack warning even in a full batch", () => {
  const sim = new LittleFireSim({ width: 480, height: 270 });
  sim.startGame("range");
  const audio = sim["soundSystem"];
  for (let i = 0; i < 41; i++) audio.soundAt("amb-leaves", sim.hero);
  expect(audio.soundCues).toHaveLength(40);
  for (let i = 0; i < 8; i++) audio.soundAt("foe-melee-strike", sim.hero);
  audio.soundAt("foe-bat-tell", sim.hero);
  expect(audio.soundCues).toHaveLength(48);
  expect(audio.soundCues.at(-1)?.event).toBe("foe-bat-tell");
  expect(audio.cueStats).toMatchObject({ full: 2, peak: 48, last: "amb-leaves" });
});

it("kicks up short arcs from alternating boots without advancing gameplay RNG", async () => {
  const { ParticleSystem } = await import("./systems/particles");
  const sim = new LittleFireSim({ width: 320, height: 180 });
  sim.startGame("range");
  const particles: typeof sim.particles = [];
  const fx = new ParticleSystem({ ...sim["ctx"], calm: false, particles, rand: () => { throw Error("gameplay RNG"); } });
  const boot = { x: 0, y: 0, z: 0, yaw: 0, walkPhase: Math.PI };
  fx.footSpray(boot, "snow");
  fx.footSpray({ ...boot, walkPhase: Math.PI * 2 }, "water");
  expect(particles[0].x).toBe(-particles[3].x);
  for (let i = 0; i < 7; i++) fx.stepParticles();
  expect(particles.every(p => p.z > 0 && p.vz < 0)).toBe(true);
  for (let i = 0; i < 6; i++) fx.stepParticles();
  expect(particles).toHaveLength(0);
});

it("uses stone footsteps on village flagstones and snow when they are buried", () => {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  sim.startGame("range");
  const { x, y } = sim.villageDressing!.paving[0];
  const hero = { ...sim.hero, x, y, z: sim.surfaceZ(x, y) };
  let depth = 0;
  const audio = new SoundSystem({ ...sim["ctx"], hero, listener: hero, earAt: () => hero, snowDepthAt: () => depth });
  audio.stepSound();
  depth = 1;
  audio.stepSound();
  expect(audio.soundCues.map(c => c.event).filter(e => e.startsWith("step-"))).toEqual(["step-stone", "step-snow"]);
});
