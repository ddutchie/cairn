import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { isRunOver } from "@cairn/shared/arcade/pixel/results";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { fbm, fbmSampler } from "@cairn/shared/arcade/pixel/terrain";
import { LANDING_TIME, applyRelic, freshVoyage, goldFor, landRect, relicFor } from "@cairn/shared/arcade/wayfinder/treasure";
import { DAY_FRAMES, WD, WayfinderSim, type Isle } from "@cairn/shared/arcade/wayfinder/sim";

describe("WayfinderSim", () => {
  it("builds harbours, note islands, crates, and overdue storms from workspace projects", () => {
    const sim = new WayfinderSim({ width: 200, height: 360, projects: DEMO_ARCADE_PROJECTS });
    expect(sim.harbours.length).toBeGreaterThanOrEqual(4);
    expect(sim.islands.length).toBeGreaterThanOrEqual(10);
    expect(sim.allCrates.length).toBeGreaterThan(0);
    expect(sim.stormTasks.length).toBeGreaterThan(0);
    expect(sim.worldPixels.length).toBe(WD * 900 * 4);
  });

  it("steers on drag, clears steering on finger lift, and toggles the map", () => {
    const sim = new WayfinderSim({ width: 220, height: 380, projects: DEMO_ARCADE_PROJECTS, hud: { ...NO_HUD, top: 10 } });
    // Start sailing
    sim.down(110, 200);
    expect(sim.state).toBe("sail");
    expect(sim.events).toContain("start");

    // Drag to steer, then lift finger
    sim.down(160, 140);
    expect(sim.steer).toEqual({ x: 160, y: 140 });
    sim.move(170, 130);
    expect(sim.steer).toEqual({ x: 170, y: 130 });
    sim.step();
    expect(sim.boat.v).toBeGreaterThan(0);
    sim.up();
    expect(sim.steer).toBeNull();

    // Tap map button (top-left under hud.top)
    sim.down(12, 20);
    expect(sim.state).toBe("map");
    // Tap again to close map
    sim.down(110, 200);
    expect(sim.state).toBe("sail");
  });

  it("loads crates at Today and centers camX on wide unfolded screens", () => {
    const sim = new WayfinderSim({ width: 700, height: 320, projects: DEMO_ARCADE_PROJECTS });
    sim.down(100, 100);
    for (let i = 0; i < 10; i++) sim.step();
    expect(sim.camX).toBe(Math.round((WD - 700) / 2));
    // Boat starts near Today lighthouse so crates load immediately
    expect(sim.boat.cargo.length).toBeGreaterThan(0);
    expect(sim.events).toContain("load");
  });

  it("bobs gently in place on the title screen with fishing and swimming crew", () => {
    const sim = new WayfinderSim({ width: 220, height: 380, projects: DEMO_ARCADE_PROJECTS });
    const startX = sim.boat.x;
    const startY = sim.boat.y;
    for (let i = 0; i < 240; i++) sim.step();
    expect(sim.boat.x).toBe(startX);
    expect(sim.boat.y).toBe(startY);
    expect(Math.abs(sim.boat.a)).toBeLessThanOrEqual(0.15);
    expect(sim.crew.cast).toBeGreaterThan(0);
    expect(sim.crew.swim).toBe("swim");
    expect(sim.score).toBe(0);
    expect(sim.events).toEqual([]);
  });
});

describe("Wayfinder fog dirty tracking", () => {
  it("reports only the fog cells a reveal changed, once", () => {
    const sim = new WayfinderSim({ width: 180, height: 320, projects: DEMO_ARCADE_PROJECTS });
    sim.takeFogDirty();
    expect(sim.takeFogDirty()).toBeNull();
    sim.reveal(400, 300, 24);
    const d = sim.takeFogDirty()!;
    expect(d[0]).toBeLessThanOrEqual(50);
    expect(d[2]).toBeGreaterThanOrEqual(49);
    expect(d[2] - d[0]).toBeLessThanOrEqual(7);
    expect(sim.takeFogDirty()).toBeNull();
    sim.reveal(400, 300, 24);
    expect(sim.takeFogDirty()).toBeNull();
  });
});

describe("Wayfinder island landings", () => {
  const start = (width = 180, height = 320, hud = NO_HUD) => {
    const sim = new WayfinderSim({ width, height, hud, inputMode: width > 200 ? "pointer" : "touch", projects: DEMO_ARCADE_PROJECTS });
    sim.setKey("Space", true);
    expect(sim.state).toBe("sail");
    return sim;
  };
  /** Park the boat in open water just off an island and let one frame pass. */
  const anchorBeside = (sim: WayfinderSim, pick = (is: Isle) => !is.explored) => {
    for (const is of sim.islands.filter(pick)) {
      for (let a = 0; a < Math.PI * 2; a += 0.2) {
        for (let d = is.r * 0.9; d < is.r * 1.4 + 10; d += 1) {
          const x = is.x + Math.cos(a) * d, y = is.y + Math.sin(a) * d;
          if (x < 8 || y < 8 || x > WD - 8 || y > 892) continue;
          if (sim.E[(y | 0) * WD + (x | 0)] > 0.02) continue;
          const near = sim.islands.filter((o) => !o.explored && Math.hypot(o.x - x, o.y - y) < o.r * 1.4 + 12);
          if (near.length !== 1 || near[0] !== is) continue;
          Object.assign(sim.boat, { x, y, v: 0 });
          sim.step();
          if (sim.nearIsland === is) return is;
        }
      }
    }
    throw new Error("no anchorage found");
  };
  it("offers a landing only beside an unexplored note island at low speed", () => {
    const sim = start();
    const is = anchorBeside(sim);
    expect(sim.nearIsland).toBe(is);
    sim.boat.v = 1.5;
    expect(sim.findLanding()).toBeNull();
    sim.boat.v = 0;
    sim.kraken.phase = "up";
    expect(sim.findLanding()).toBeNull();
    sim.kraken.phase = "none";
    Object.assign(sim.boat, { x: sim.today.x, y: sim.today.y + 22 });
    expect(sim.findLanding()).toBeNull();
  });

  it("lands by tapping the prompt: gold, a relic and the chart at once, for a little of the day", () => {
    const sim = start();
    const is = anchorBeside(sim, (o) => !o.orphan);
    const clock = sim.clock, score = sim.score;
    const r = landRect(sim.W, sim.H, sim.hud, sim.boat.cargo.length);
    sim.down(r.x + r.w / 2, r.y + r.h / 2);
    expect(sim.state).toBe("sail");
    expect(sim.steer).toBeNull();
    expect(is.explored && is.charted).toBe(true);
    expect(sim.score).toBe(score + goldFor(is));
    expect(sim.clock).toBe(clock + LANDING_TIME);
    expect(sim.voyage).not.toEqual(freshVoyage());
    expect(sim.events).toEqual(expect.arrayContaining(["dock", "loot"]));
    expect(sim.pops[0]).toMatchObject({ head: "ISLAND EXPLORED" });
    // Once only.
    sim.step();
    expect(sim.nearIsland).not.toBe(is);
    const after = sim.score;
    sim.land(is);
    expect(sim.score).toBe(after);
  });

  it("lands from the keyboard too", () => {
    for (const key of ["KeyE", "Space", "Enter"]) {
      const sim = start(480, 320), is = anchorBeside(sim);
      expect(sim.setKey(key, true)).toBe(true);
      expect(is.explored).toBe(true);
    }
  });

  it("keeps the prompt inside the safe area on a phone and a wide Duo with insets", () => {
    for (const [w, h, hud] of [[180, 320, { ...NO_HUD, top: 20, bottom: 12, left: 0, right: 0 }], [340, 250, { ...NO_HUD, top: 5, bottom: 12, left: 4, right: 31 }]] as const) {
      const r = landRect(w, h, hud, 3);
      expect(r.x).toBeGreaterThanOrEqual(hud.left);
      expect(r.x + r.w).toBeLessThanOrEqual(w - hud.right);
      expect(r.y + r.h).toBeLessThanOrEqual(h - hud.bottom);
    }
  });

  it("puts the islands its note links to on the chart, up to three", () => {
    const sim = start();
    const is = sim.islands.find((o) => o.links.some((j) => !sim.islands[j].charted))!;
    const before = sim.charted, unseen = is.links.filter((j) => !sim.islands[j].charted).length;
    sim.land(is);
    expect(is.links.filter((j) => sim.islands[j].charted).length).toBeGreaterThan(0);
    expect(sim.charted).toBeLessThanOrEqual(before + 1 + Math.min(3, unseen));
    expect(sim.charted).toBe(sim.islands.filter((o) => o.charted).length);
  });

  it("brings the project's waiting crate aboard, unless the hold is full", () => {
    const has = (sim: WayfinderSim) => sim.islands.find((o) => !o.orphan && sim.crates.some((c) => c.p === o.p))!;
    const sim = start(), is = has(sim), waiting = sim.crates.length;
    sim.land(is);
    expect(sim.boat.cargo).toHaveLength(1);
    expect(sim.boat.cargo[0].p).toBe(is.p);
    expect(sim.crates).toHaveLength(waiting - 1);

    const full = start(), other = has(full);
    while (full.boat.cargo.length < full.holdSize) full.boat.cargo.push(full.crates.pop()!);
    full.voyage.cargo = 0;
    const left = full.crates.length, held = full.boat.cargo.length;
    full.land(other);
    expect(full.boat.cargo.length).toBeLessThanOrEqual(full.holdSize);
    expect(full.crates.length + full.boat.cargo.length).toBe(left + held);
  });

  it("gives each kind of note its own relic, the same one every time", () => {
    const note = { i: 4, orphan: false, words: 100, links: [] as number[] };
    expect(relicFor({ ...note, orphan: true }, true)).toBe("DEEP RELIC");
    expect(relicFor(note, true)).toBe("STORM GLASS");
    expect(relicFor({ ...note, links: [1, 2, 3], words: 2000 }, false)).toBe("SPYGLASS");
    expect(relicFor({ ...note, words: 1200 }, false)).toBe("BLESSED HOLD");
    const plain = new Set(Array.from({ length: 30 }, (_, i) => relicFor({ ...note, i }, false)));
    expect([...plain].sort()).toEqual(["KNOT CHARM", "KRAKEN TOOTH"]);
    expect(goldFor({ ...note, words: 3000 })).toBeGreaterThan(goldFor(note));
    expect(goldFor({ ...note, orphan: true })).toBeGreaterThan(goldFor(note));
  });

  it("a storm glass weakens its project's storm; the next island there gives something else", () => {
    const sim = start();
    const storm = sim.storms.find((s) => sim.islands.filter((o) => !o.orphan && o.p === s.p).length > 1 && sim.storms.filter((x) => x.p === s.p).length === 1)!;
    const [one, two] = sim.islands.filter((o) => !o.orphan && o.p === storm.p), r = storm.r;
    sim.land(one);
    expect(storm.r).toBeLessThan(r);
    expect(sim.voyage.storm).toBeGreaterThan(0);
    const kept = sim.voyage.storm;
    sim.land(two);
    expect(sim.voyage.storm).toBe(kept);
  });

  it("relics help up to a limit", () => {
    const v = freshVoyage();
    for (let i = 0; i < 9; i++) for (const r of ["KNOT CHARM", "SPYGLASS", "BLESSED HOLD", "DEEP RELIC", "STORM GLASS", "KRAKEN TOOTH"] as const) applyRelic(v, r);
    expect(v).toEqual({ speed: 0.32, fog: 48, cargo: 2, storm: 0.4, kraken: 2 });
  });
});

describe("Wayfinder world build", () => {
  it("samples fbm bit for bit, and answers thresholds the same way", () => {
    const s = fbmSampler(4);
    for (let y = 0; y < 60; y += 0.7) {
      for (let x = 0; x < 60; x += 0.3) {
        const v = fbm(x, y, 4);
        expect(s.at(x, y)).toBe(v);
        for (const th of [0.3, 0.5, 0.55, 0.7]) expect(s.above(x, y, th)).toBe(v > th);
      }
    }
  });

  it("reuses the world for the same workspace but gives each game its own islands", () => {
    const a = new WayfinderSim({ width: 200, height: 360, projects: DEMO_ARCADE_PROJECTS });
    a.islands[0].charted = true;
    const b = new WayfinderSim({ width: 300, height: 360, projects: DEMO_ARCADE_PROJECTS });
    expect(b.worldPixels).toBe(a.worldPixels);
    expect(b.islands[0]).not.toBe(a.islands[0]);
    expect(b.islands[0].charted).toBe(false);
    expect(b.all).toContain(b.today);
    expect(b.all).not.toContain(a.today);
  });

  it("guards empty workspaces, round-robins notes, brakes, records cleared crates, and centers tall camY", () => {
    // Empty workspace does not end on frame 1
    const empty = new WayfinderSim({ width: 220, height: 1100, projects: [{ id: "e", name: "EMPTY", accent: "#2ec4b6", biome: "tropic", tasks: [], notes: [] }] });
    expect(empty.camY).toBe((900 - 1100) / 2);
    empty.down(100, 100);
    empty.step();
    expect(empty.state).toBe("sail");

    // Round-robin keeps second project's notes even when first has 40 notes
    const manyNotes = Array.from({ length: 40 }, (_, i) => ({ id: `a${i}`, title: `A${i}`, words: 100, links: [] }));
    const twoProj = new WayfinderSim({
      width: 220,
      height: 320,
      projects: [
        { id: "p1", name: "ONE", accent: "#2ec4b6", biome: "tropic", tasks: [], notes: manyNotes },
        { id: "p2", name: "TWO", accent: "#ff9e44", biome: "desert", tasks: [], notes: [{ id: "b0", title: "SECOND PROJ", words: 100, links: [] }] },
      ],
    });
    expect(twoProj.islands.some((is) => is.title === "SECOND PROJ")).toBe(true);

    // ArrowDown brakes the boat
    const sim = new WayfinderSim({ width: 220, height: 320, projects: DEMO_ARCADE_PROJECTS });
    sim.down(100, 100);
    sim.boat.v = 1.5;
    sim.setKey("ArrowDown", true);
    sim.step();
    expect(sim.boat.v).toBeLessThan(1.35);

    // Harbour delivery records sim.cleared
    const h = sim.harbours[0];
    const crate = { title: "SHIP FEATURE", p: h.p!, pr: "high" as const, due: 120 };
    sim.boat.cargo.push(crate);
    sim.boat.x = h.x;
    sim.boat.y = h.y;
    sim.step();
    expect(sim.cleared).toContain("SHIP FEATURE");
    expect(isRunOver(sim)).toBe(false);
    sim.clock = DAY_FRAMES - 1;
    sim.step();
    expect(isRunOver(sim)).toBe(true);
    expect(canPause(sim.state)).toBe(false);

    for (let i = 0; i < 61; i++) sim.step();
    sim.down(100, 180);
    expect(isRunOver(sim)).toBe(false);
    expect(sim.cleared).toEqual([]);
  });
});
