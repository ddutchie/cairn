import { describe, expect, it } from "vitest";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { CELL, CORE_GX, FLOWS, InboxZeroSim, canBuildCore, generateFlow, isOnPath } from "@cairn/shared/arcade/inbox-zero/sim";
import { CORE_GY, alongFlow } from "@cairn/shared/arcade/inbox-zero/models";

function findPathCell(sim: InboxZeroSim, row = 1): [number, number] {
  for (let c = 0; c < CORE_GX; c++) {
    if (isOnPath(c, row, sim.currentFlow)) return [c, row];
  }
  throw new Error(`No path cell on row ${row}`);
}

function findBuildCellNearStart(sim: InboxZeroSim): [number, number] {
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < CORE_GX; c++) {
      if (
        canBuildCore(c, r, sim.currentFlow) &&
        [-1, 0, 1].some((dc) => [-1, 0, 1].some((dr) => (dc || dr) && isOnPath(c + dc, r + dr, sim.currentFlow)))
      ) {
        return [c, r];
      }
    }
  }
  throw new Error("No adjacent build cell near flow start");
}

describe("InboxZeroSim", () => {
  it("centers the flow and shop clear of Duo side rails", () => {
    const sim = new InboxZeroSim({
      width: 420,
      height: 320,
      projects: DEMO_ARCADE_PROJECTS,
      hud: { ...NO_HUD, top: 8, bottom: 4, right: 42 },
    });
    expect(sim.coreX).toBe(Math.floor((420 - 42 - CORE_GX * CELL) / 2));
    expect(sim.shopX0).toBeGreaterThanOrEqual(0);
    expect(sim.shopX0 + sim.shopW * 4).toBeLessThanOrEqual(420 - 42);
    expect(sim.shopY + sim.shopH).toBe(320 - 4);
  });

  it("places and upgrades towers beside the flow and rejects path or dead-zone taps", () => {
    const sim = new InboxZeroSim({ width: 320, height: 340, projects: DEMO_ARCADE_PROJECTS });
    // Start game from title
    sim.down(10, 10);
    expect(sim.state).toBe("intro");
    sim.events.length = 0;

    // Tap a path cell on row 0
    const [pc, pr] = findPathCell(sim, 0);
    sim.down(sim.coreX + pc * CELL + 6, sim.coreY + pr * CELL + 6);
    sim.up();
    expect(sim.towers).toHaveLength(0);
    expect(sim.toast?.s).toBe("THAT'S THE FLOW");

    // Tap far out of range
    sim.down(sim.coreX + sim.minC * CELL + 6, sim.coreY + 4 * CELL + 6);
    sim.up();
    expect(sim.towers).toHaveLength(0);
    expect(canBuildCore(sim.minC, 4, sim.currentFlow)).toBe(false);

    // Drag to preview area of effect, then drag back onto shop to cancel
    const [bc, br] = findBuildCellNearStart(sim);
    sim.down(sim.coreX + bc * CELL + 6, sim.coreY + br * CELL + 6);
    expect(sim.cursor).not.toBeNull();
    expect(sim.towers).toHaveLength(0);
    sim.move(sim.coreX + bc * CELL + 6, sim.shopY + 4);
    sim.up();
    expect(sim.cursor).toBeNull();
    expect(sim.towers).toHaveLength(0);

    // Drag to valid buildable cell and release -> places #QUICK (cost 10)
    sim.down(sim.coreX + (bc + 1) * CELL + 6, sim.coreY + br * CELL + 6);
    sim.move(sim.coreX + bc * CELL + 6, sim.coreY + br * CELL + 6);
    sim.up();
    expect(sim.towers).toHaveLength(1);
    expect(sim.focus).toBe(30);

    // Tap same tower -> upgrades (cost 8)
    sim.down(sim.coreX + bc * CELL + 6, sim.coreY + br * CELL + 6);
    sim.up();
    expect(sim.towers[0].lvl).toBe(1);
    expect(sim.focus).toBe(22);
    expect(sim.events).toEqual(["error", "error", "place", "upgrade"]);
  });

  it("triage fires on incoming tasks and earns focus and score", () => {
    const sim = new InboxZeroSim({
      width: 180,
      height: 360,
      projects: [{ id: "p1", name: "TEST", accent: "#2ec4b6", biome: "tropic", tasks: [{ title: "TASK", priority: "low", dueMin: 60, overdue: false }], notes: [] }],
    });
    sim.down(10, 10);
    // Place #QUICK right next to the start of the path
    const [bc, br] = findBuildCellNearStart(sim);
    const cell = sim.lay.cell;
    sim.down(sim.coreX + bc * cell + cell / 2, sim.coreY + br * cell + cell / 2);
    sim.up();
    for (let i = 0; i < 600 && sim.state !== "win"; i++) sim.step();
    expect(sim.state).toBe("win");
    expect(sim.triaged).toBe(1);
    expect(sim.score).toBeGreaterThan(0);
  });

  it("gives each project its own flow, refunding tags when it changes", () => {
    const project = (id: string) => ({ id, name: id, accent: "#2ec4b6", biome: "tropic" as const, tasks: [{ title: "T", priority: "low" as const, dueMin: 60, overdue: false }], notes: [] });
    const sim = new InboxZeroSim({ width: 180, height: 360, projects: [project("a"), project("b")] });
    sim.down(10, 10);
    const [bc, br] = findBuildCellNearStart(sim);
    const cell = sim.lay.cell;
    sim.down(sim.coreX + bc * cell + cell / 2, sim.coreY + br * cell + cell / 2);
    sim.up();
    const spent = sim.towers[0].spent;
    const before = sim.focus;
    for (let i = 0; i < 900 && sim.wave === 0; i++) sim.step();
    expect(sim.flow).toBe(1);
    expect(sim.towers).toHaveLength(0);
    expect(sim.focus).toBeGreaterThanOrEqual(before + spent + 15);
  });

  it("every flow runs from the top to the board and leaves room to build", () => {
    FLOWS.forEach((_, flow) => {
      expect(isOnPath(7, CORE_GY - 1, flow)).toBe(true);
      let cells = 0;
      for (let r = 0; r < CORE_GY; r++) for (let c = 0; c < CORE_GX; c++) if (canBuildCore(c, r, flow)) cells++;
      expect(cells).toBeGreaterThan(150);
    });
  });

  it("scales cell size to clear mobile HUD/shop, launches wave early, sorts biggest projects first, and fixes tower targeting", () => {
    // Short mobile screen with HUD insets still keeps full board above shopY
    const compact = new InboxZeroSim({ width: 233, height: 270, hud: { ...NO_HUD, top: 20, bottom: 20 }, projects: DEMO_ARCADE_PROJECTS });
    expect(compact.topY + CORE_GY * compact.lay.cell).toBeLessThanOrEqual(compact.shopY);

    // Sorts by task count BEFORE slicing to MAX_WAVES
    const mk = (id: string, n: number) => ({
      id,
      name: id,
      accent: "#2ec4b6",
      biome: "tropic" as const,
      tasks: Array.from({ length: n }, (_, i) => ({ title: `T${i}`, priority: "low" as const, dueMin: 60, overdue: false })),
      notes: [],
    });
    const sorted = new InboxZeroSim({
      width: 240,
      height: 320,
      projects: [mk("tiny1", 1), mk("tiny2", 1), mk("tiny3", 1), mk("tiny4", 1), mk("tiny5", 1), mk("big", 9)],
    });
    expect(sorted.waves.some((w) => w.name === "big")).toBe(true);

    // START WAVE button skips intro wait
    sorted.down(10, 10);
    expect(sorted.state).toBe("intro");
    const sb = sorted.startWaveBtnRect();
    sorted.down(sb.x + 4, sb.y + 4);
    expect(sorted.state).toBe("wave");

    // #BUG prefers unslowed cards & scales slow; #FOCUS targets highest-HP card; #BATCH mortar hits dead target coordinates
    const pt = alongFlow(14, sorted.lay, sorted.currentFlow);
    sorted.cards = [
      { title: "SLOWED", pr: "low", d: 6, hp: 4, max: 4, slow: 30, flash: 0, x: pt.x, y: pt.y, dir: 0 },
      { title: "FRESH", pr: "urgent", d: 24, hp: 26, max: 26, slow: 0, flash: 0, x: pt.x, y: pt.y, dir: 0 },
    ];
    sorted.towers = [
      { id: "bug", c: 2, r: 1, x: pt.x + 10, y: pt.y, lvl: 1, spent: 27, a: -Math.PI / 2, cd: 0, kick: 0 },
      { id: "focus", c: 2, r: 2, x: pt.x - 10, y: pt.y, lvl: 0, spent: 25, a: -Math.PI / 2, cd: 0, kick: 0 },
    ];
    sorted.queue = [];
    for (let i = 0; i < 12; i++) sorted.step();
    expect(sorted.cards[1].hp).toBeLessThan(26); // #FOCUS hit highest-HP card
    expect(sorted.cards[1].slow).toBeGreaterThan(80); // #BUG scaled slow duration on upgrade and skipped already-slowed SLOWED card
    // Dead target mortar still keeps tx/ty and triggers splash explosion on nearby card along the flow
    const bPt = alongFlow(20, sorted.lay, sorted.currentFlow);
    const victim = { title: "GONE", pr: "low" as const, d: 20, hp: 1, max: 1, slow: 0, flash: 0, x: bPt.x, y: bPt.y, dir: 0, gone: true };
    const bystander = { title: "NEAR", pr: "low" as const, d: 24, hp: 4, max: 4, slow: 0, flash: 0, x: bPt.x, y: bPt.y, dir: 0 };
    sorted.cards = [bystander];
    sorted.towers = [];
    sorted.shots = [{ x: victim.x - 1, y: victim.y, tx: victim.x, ty: victim.y, target: victim, dmg: 2, T: { id: "batch", name: "#BATCH", c: "#e3a23b", l: "#fff0a8", cost: 30, range: 34, rate: 64, dmg: 3, splash: 26, blurb: "SPLASH" }, v: 2, life: 10, c: "#fff0a8" }];
    sorted.step();
    expect(bystander.hp).toBe(2);
  });

  it("generates procedural orthogonal flows across 30 seeds that reach core exit and leave >150 buildable cells", () => {
    const lens = new Set<number>();
    for (let s = 1; s <= 30; s++) {
      const flow = generateFlow(s * 977);
      expect(isOnPath(7, CORE_GY - 1, flow)).toBe(true);
      let buildable = 0;
      for (let r = 0; r < CORE_GY; r++) for (let c = 0; c < CORE_GX; c++) if (canBuildCore(c, r, flow)) buildable++;
      expect(buildable).toBeGreaterThan(150);
      lens.add(Math.round(flow.len));
    }
    expect(lens.size).toBeGreaterThan(3);
  });
});
