import { expect, it } from "vitest";
import { benchStep, SIEGE_FOES, startNightBench } from "./bench";
import { LittleFireSim } from "./sim";

it("holds a night siege for its minutes, with foes always up and nothing dying", () => {
  const sim = new LittleFireSim({ width: 233, height: 339 });
  const bench = startNightBench(sim, 8, 2);
  const phases = new Set<string>();
  let kills = 0, steps = 0;
  for (; bench.phase !== "done" && steps < 60 * 200; steps++) {
    benchStep(sim, bench);
    phases.add(bench.phase);
    if (bench.phase.startsWith("siege")) {
      expect(sim.phase).toBe("night");
      expect(sim.enemies.filter(e => e.hp > 0).length).toBeGreaterThanOrEqual(SIEGE_FOES - 4); // the bot may fell some in the same step
    }
    sim.step();
    kills += sim.enemies.filter(e => e.hp <= 0).length ? 1 : 0;
    expect(sim.state).toBe("play");
    expect(sim.fire.lit).toBe(true);
    sim.events.length = 0;
  }
  expect([...phases]).toEqual(["dusk", "siege 1", "siege 2", "done"]);
  expect(kills).toBeGreaterThan(20);
}, 30_000);
