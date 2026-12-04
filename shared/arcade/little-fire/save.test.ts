import { describe, expect, it } from "vitest";
import { DEMO_DATA, type ArcadeProject } from "../pixel/arcade-data";
import { Autopilot, playDay } from "./autopilot";
import { checkSave, SAVE_VERSION, type LittleFireSave, type ValhallaRecord } from "./save";
import { CYCLE_FRAMES, LittleFireSim } from "./sim";

const SIZE = { width: 233, height: 320 };

/** A host's storage: what the sim last wrote (null when it cleared the run). */
function storage() {
  const store = { save: undefined as LittleFireSave | null | undefined, writes: 0 };
  const write = (save: LittleFireSave | ValhallaRecord | null) => {
    store.save = save === null ? null : JSON.parse(JSON.stringify(save));
    store.writes++;
    return true;
  };
  return { store, write };
}

/** A run played through its first day and into the morning of day 2, then on to midday. */
function playedRun() {
  const sim = new LittleFireSim(SIZE);
  sim.startGame("range");
  const bot = new Autopilot();
  playDay(sim, bot);
  expect(sim.day).toBe(2);
  for (let i = 0; i < 900; i++) {
    bot.tick(sim);
    sim.step();
  }
  expect(sim.phase).toBe("day");
  return sim;
}

/** What a saved run is made of, read back from a sim, for comparing two sims. */
function runState(sim: LittleFireSim) {
  return JSON.stringify({
    day: sim.day, phase: sim.phase, cycleTick: sim.cycleTick, score: sim.score, rand: sim.rand.state,
    hero: [sim.hero.x, sim.hero.y, sim.hero.hp, sim.hero.maxHp, sim.hero.wood], fire: sim.fire,
    trees: sim.trees.map(tree => [tree.id, tree.hp, tree.respawnTimer]),
    camps: sim.npcs.map(npc => [npc.id, npc.level, npc.stackFuel]), torches: sim.torches, upgrades: sim.upgrades,
    enemies: sim.enemies.map(e => [e.kind, Math.round(e.x), Math.round(e.y), e.hp]),
  });
}

function resume(save: LittleFireSave, projects?: ArcadeProject[]) {
  const sim = new LittleFireSim({ ...SIZE, save, projects });
  expect(sim.savedRun).toBeTruthy();
  expect(sim.continueRun()).toBe(true);
  return sim;
}

describe("Saved runs", () => {

  it("shows the saved run behind the title on the first CONTINUE, and plays it on the second", () => {
    const { store, write } = storage();
    const played = playedRun();
    played.suspend();
    played.persist(write);
    const save = store.save!;
    const sim = new LittleFireSim({ ...SIZE, save });
    expect(sim.pressContinue()).toBe(true);
    expect(sim.state).toBe("title");
    expect(sim.previewingSave).toBe(true);
    expect(sim.day).toBe(save.day);
    expect(sim.torches).toEqual(save.torches);
    expect(sim.savedRun).toBeTruthy();
    // The title runs a while behind the preview; the run still resumes as saved.
    for (let i = 0; i < 120; i++) sim.step();
    sim.pressContinue();
    expect(sim.state).toBe("play");
    expect(sim.previewingSave).toBe(false);
    expect(runState(sim)).toBe(runState(resume(save)));
  });

  it("starts a new run over a previewed save once confirmed", () => {
    const { store, write } = storage();
    const played = playedRun();
    played.suspend();
    played.persist(write);
    const sim = new LittleFireSim({ ...SIZE, save: store.save! });
    sim.pressContinue();
    sim.requestNewRun("melee");
    expect(sim.state).toBe("title");
    sim.requestNewRun("melee");
    expect(sim.state).toBe("play");
    expect(sim.day).toBe(1);
    expect(sim.previewingSave).toBe(false);
  });
  it("writes a dawn checkpoint when a run starts and as each day begins", () => {
    const { store, write } = storage();
    const sim = new LittleFireSim(SIZE);
    sim.startGame("magic");
    sim.persist(write);
    expect(store.save?.kind).toBe("dawn");
    expect(store.save?.day).toBe(1);
    playDay(sim, new Autopilot());
    sim.persist(write);
    expect(store.save).toMatchObject({ kind: "dawn", day: 2, phase: "day", heroClass: "magic" });
  });

  it("puts a daytime save back exactly", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.suspend();
    sim.persist(write);
    const save = store.save!;
    expect(save.kind).toBe("day");
    expect(save.trees.length).toBeGreaterThan(0);

    const resumed = resume(save);
    expect(resumed.state).toBe("play");
    expect(runState(resumed)).toBe(runState(sim));
    // Saving the resumed run straight away gives back the same save.
    const again = storage();
    resumed.suspend();
    resumed.persist(again.write);
    expect(again.store.save).toEqual(save);
  });

  it("plays a loaded save the same way every time", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.suspend();
    sim.persist(write);
    const a = resume(store.save!);
    const b = resume(store.save!);
    for (let i = 0; i < CYCLE_FRAMES; i++) {
      a.step();
      b.step();
    }
    expect(a.day).toBe(3);
    expect(runState(a)).toBe(runState(b));
  });

  it("keeps the saved world when the workspace has changed since", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.suspend();
    sim.persist(write);
    const bridges = JSON.stringify(sim.bridges);

    // A finished task and a new project: a fresh run here would get a different valley.
    const changed: ArcadeProject[] = [
      { ...DEMO_DATA.projects[0], tasks: DEMO_DATA.projects[0].tasks.slice(1) },
      ...DEMO_DATA.projects.slice(1),
      { ...DEMO_DATA.projects[1], id: "new-project", name: "Brand New" },
    ];
    const fresh = new LittleFireSim({ ...SIZE, projects: changed });
    fresh.startGame("range");
    expect(JSON.stringify(fresh.bridges)).not.toBe(bridges);

    const resumed = resume(store.save!, changed);
    expect(JSON.stringify(resumed.bridges)).toBe(bridges);
    expect(runState(resumed)).toBe(runState(sim));

    // Starting over from the title uses the workspace as it is now.
    const title = new LittleFireSim({ ...SIZE, projects: changed, save: store.save });
    title.requestNewRun("range");
    title.requestNewRun("range");
    expect(JSON.stringify(title.bridges)).toBe(JSON.stringify(fresh.bridges));
  });

  it("keeps the last save at night and underground", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.persist(write);
    const writes = store.writes;

    sim.phase = "night";
    sim.suspend();
    sim.persist(write);
    expect(store.writes).toBe(writes);

    sim.phase = "day";
    sim.discoverCave(false);
    Object.assign(sim.hero, sim.caveEntrance);
    expect(sim.enterCave()).toBe(true);
    sim.suspend();
    sim.persist(write);
    expect(store.writes).toBe(writes);
  });

  it("saves quietly every 30 seconds of daytime", () => {
    const sim = new LittleFireSim(SIZE);
    sim.startGame("range");
    const { store, write } = storage();
    sim.persist(write);
    for (let i = 0; i < 1900; i++) sim.step();
    sim.persist(write);
    expect(store.save?.kind).toBe("day");
  });

  it("clears the save when the run is lost, and keeps it after a fall in the cavern", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.persist(write);
    expect(store.save).toBeTruthy();

    sim.discoverCave(false);
    Object.assign(sim.hero, sim.caveEntrance);
    sim.enterCave();
    sim.hero.hp = 0;
    (sim as unknown as { endRun(reason: string, focus: "hero"): void }).endRun("FALLEN", "hero");
    expect(sim.storyCard?.kind).toBe("fell");
    sim.persist(write);
    expect(store.save).toBeTruthy();

    sim.fire.fuel = 0;
    (sim as unknown as { endRun(reason: string, focus: "fire"): void }).endRun("OUT", "fire");
    expect(sim.state).toBe("over");
    sim.persist(write);
    expect(store.save).toBeNull();
  });

  it("asks before a new run replaces a saved one", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.suspend();
    sim.persist(write);
    const title = new LittleFireSim({ ...SIZE, save: store.save });
    expect(title.continueButtonRect()).toBeTruthy();
    expect(title.heroClass).toBe("range");

    title.requestNewRun("melee");
    expect(title.state).toBe("title");
    expect(title.confirmNewRun).toBe(true);
    title.requestNewRun("melee");
    expect(title.state).toBe("play");
    expect(title.day).toBe(1);
    expect(title.savedRun).toBeNull();
    title.persist(write);
    expect(store.save).toMatchObject({ day: 1, heroClass: "melee" });
  });

  it("continues with Enter on the title screen: once to show the run, again to play it", () => {
    const sim = playedRun();
    const { store, write } = storage();
    sim.suspend();
    sim.persist(write);
    const title = new LittleFireSim({ ...SIZE, inputMode: "pointer", save: store.save });
    title.setKey("Enter", true);
    expect(title.state).toBe("title");
    title.setKey("Enter", false);
    title.setKey("Enter", true);
    expect(title.state).toBe("play");
    expect(title.day).toBe(2);
  });

  it("clears a save from an older version, once, with a note", () => {
    const { store, write } = storage();
    const sim = new LittleFireSim({ ...SIZE, save: { v: SAVE_VERSION + 99, day: 4 } });
    expect(sim.savedRun).toBeNull();
    expect(sim.saveNotice).toBeTruthy();
    sim.persist(write);
    expect(store.save).toBeNull();
    expect(checkSave(undefined).status).toBe("none");
    expect(checkSave({ v: SAVE_VERSION }).status).toBe("stale");
  });
});
