/* global nativeClockMS */
import { LittleFireSim } from "../../../shared/arcade/little-fire/sim";
import { NO_HUD } from "../../../shared/arcade/pixel/hud";
import { setupNight8 } from "../../../scripts/arcade-play/games";

// Deliberately no DOM, WebGL, or WebView APIs. The native host owns the clock.
globalThis.runNativeSimulation = () => {
  const width = 233;
  const height = 320;
  const sim = new LittleFireSim({ width, height, hud: NO_HUD, inputMode: "touch", best: 0, projects: [] });
  setupNight8(sim, width, height);
  const samples = [];
  let enemyPeak = sim.enemies.length;
  for (let i = 0; i < 240; i++) {
    const start = nativeClockMS();
    sim.step();
    samples.push(nativeClockMS() - start);
    enemyPeak = Math.max(enemyPeak, sim.enemies.length);
  }
  samples.sort((a, b) => a - b);
  return {
    steps: samples.length, day: sim.day, phase: sim.phase, enemyPeak,
    p50: samples[119], p95: samples[227], p99: samples[237], max: samples[239]
  };
};
