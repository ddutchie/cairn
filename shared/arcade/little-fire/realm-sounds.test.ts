import { describe, expect, it } from "vitest";
import { CATEGORY_TARGET, measureTones, mixCategory } from "../pixel/mastering";
import { cuePriority, soundTakes } from "../pixel/sound";
import { MAX_EFFECT_SECONDS } from "../pixel/synth";
import { DREAM, DREAM_DOOR } from "./dream-camp";
import { REALM_SOUNDS } from "./realm-sounds";
import { enterRealm, startOnDay, type RoomRealmId } from "./realm-start";
import { LittleFireSim } from "./sim";

function run(place: RoomRealmId | "camp") {
  const sim = new LittleFireSim({ width: 233, height: 320 });
  startOnDay(sim, 13);
  expect(enterRealm(sim, place)).toBe(true);
  return sim;
}
/** What was heard since the last look. */
function heard(sim: LittleFireSim): string[] {
  const all = [...sim.soundCues.map(c => c.event as string), ...sim.events];
  sim.soundCues.length = 0;
  sim.events.length = 0;
  return all;
}

describe("the World Tree's sounds", () => {
  it.each(Object.keys(REALM_SOUNDS))("%s is mastered to its category, and fits an effect", event => {
    const [take] = soundTakes(event);
    const { loudness, peak } = measureTones(take);
    expect(Math.abs(loudness - CATEGORY_TARGET[mixCategory(event)])).toBeLessThan(1.5);
    expect(peak).toBeLessThan(0.9);
    for (const t of take) expect(t.at + t.d).toBeLessThanOrEqual(MAX_EFFECT_SECONDS);
    // Never dropped for a footstep.
    expect(cuePriority(event)).toBeGreaterThan(0);
  });

  it.each(["bifrost", "muspelheim", "niflheim", "jotunheim", "svartalfheim", "helheim"] as const)("the way into %s has its own sound", id => {
    expect(heard(run(id)).filter(e => e.startsWith("arch-"))).toEqual([`arch-${id}`]);
  });

  it("hears the ember, Ratatoskr, the runestone and the way back out", () => {
    const sim = run("camp"), rs = sim.realmSystem;
    heard(sim);
    Object.assign(sim.hero, { x: DREAM.x - 20, y: DREAM.y });
    rs.interact();
    expect(heard(sim)).toEqual(["ember-draw"]);
    Object.assign(sim.hero, { x: rs.ratatoskr.x, y: rs.ratatoskr.y - 20 });
    rs.interact();
    expect(heard(sim)).toEqual(["ratatoskr"]);
    sim.storyCard = null;
    Object.assign(sim.hero, DREAM_DOOR);
    rs.interact();
    expect(sim.realm).toBeNull();
    expect(heard(sim)).toEqual(["tree-out"]);
    expect(sim.readRunestone(true)).toBe(true);
    expect(heard(sim)).toEqual(["rune-read"]);
  });

  it("gives the lantern's shutter a voice each way", () => {
    const sim = run("jotunheim");
    sim.step();
    heard(sim);
    sim.realmSystem.interact();
    sim.step();
    sim.realmSystem.interact();
    expect(heard(sim).filter(e => e.startsWith("lantern-"))).toEqual(["lantern-shut", "lantern-open"]);
  });
});
