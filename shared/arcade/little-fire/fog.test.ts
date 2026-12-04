import { describe, expect, it } from "vitest";
import { Fog, FOG_SIGHT } from "./fog";
import { LittleFireSim, MAP_OVERLAY_ENABLED } from "./sim";
import type { LittleFireSave } from "./save";

const SIZE = { width: 233, height: 320 };

function tap(sim: LittleFireSim, rect: { x: number; y: number; w: number; h: number }): void {
  sim.down(rect.x + rect.w / 2, rect.y + rect.h / 2);
  sim.up();
}

function playing() {
  const sim = new LittleFireSim(SIZE);
  sim.startGame("melee");
  for (let i = 0; i < 5; i++) sim.dismissStoryCard();
  sim.step();
  return sim;
}

describe("the overlay map", () => {
  it.skipIf(!MAP_OVERLAY_ENABLED)("cycles the MAP button off, near, far, full map, off; Tab skips the full map", () => {
    const sim = playing();
    const seen: string[] = [];
    const state = () => (sim.showMap ? "full" : sim.mapOverlay ? (sim.mapZoom ? "far" : "near") : "off");
    for (let i = 0; i < 4; i++) { tap(sim, sim.mapButtonRect()); seen.push(state()); }
    expect(seen).toEqual(["near", "far", "full", "off"]);
    const keyed: string[] = [];
    for (let i = 0; i < 3; i++) { sim.setKey("Tab", true); sim.setKey("Tab", false); keyed.push(state()); }
    expect(keyed).toEqual(["near", "far", "off"]);
  });
});

describe("the fog of war", () => {
  it("reveals a circle, and round-trips through hex", () => {
    const fog = new Fog();
    expect(fog.known(0, 0)).toBe(false);
    fog.reveal(0, 0, 100);
    expect(fog.known(0, 0)).toBe(true);
    expect(fog.known(300, 0)).toBe(false);
    const back = Fog.decode(fog.encode());
    expect(back.known(0, 0)).toBe(true);
    expect(back.known(300, 0)).toBe(false);
    expect(Fog.decode("abc").known(0, 0)).toBe(false);
  });

  it("knows the clearing and the roads from the start, and learns ground as the hero walks", () => {
    const sim = playing();
    expect(sim.fog.known(sim.fire.x, sim.fire.y)).toBe(true);
    const [x0, y0, x1, y1] = sim.roads[0];
    expect(sim.fog.known((x0 + x1) / 2, (y0 + y1) / 2)).toBe(true);
    // Somewhere off the roads, well away from the fire.
    let spot: { x: number; y: number } | null = null;
    for (let a = 0; a < 64 && !spot; a++) {
      const x = sim.fire.x + Math.cos(a) * 500, y = sim.fire.y + Math.sin(a) * 500;
      if (!sim.fog.known(x, y)) spot = { x, y };
    }
    expect(spot).not.toBeNull();
    for (let i = 0; i < 12; i++) { Object.assign(sim.hero, spot!); sim.step(); }
    expect(sim.fog.known(spot!.x, spot!.y)).toBe(true);
    expect(sim.fog.known(spot!.x + FOG_SIGHT * 2, spot!.y + FOG_SIGHT * 2)).toBe(false);
  });

  it("keeps what was explored through a save", () => {
    const sim = playing();
    sim.fog.reveal(600, 600, 60);
    sim.suspend();
    let save: LittleFireSave | null = null;
    sim.persist(s => { save = JSON.parse(JSON.stringify(s)); return true; });
    expect(typeof save!.fog).toBe("string");
    const resumed = new LittleFireSim({ ...SIZE, save: save! });
    resumed.continueRun();
    expect(resumed.fog.known(600, 600)).toBe(true);
    delete save!.fog;
    const older = new LittleFireSim({ ...SIZE, save: save! });
    older.continueRun();
    older.step();
    expect(older.fog.known(600, 600)).toBe(false);
    expect(older.fog.known(older.fire.x, older.fire.y)).toBe(true);
  });
});
