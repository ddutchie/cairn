/** A deterministic dry SFX load test. Excludes room reflections, music, hardware
 * scheduling and playback jitter. Frame times use the simulation's 60 Hz clock. */
import { LittleFireSim } from "../../shared/arcade/little-fire/sim";
import { Autopilot, setupNight } from "../../shared/arcade/little-fire/autopilot";
import { CueGate, LoudnessBudget, MAX_VOICES, voiceToSteal, type Voice } from "../../shared/arcade/pixel/mix";
import { cuePriority, soundTakes } from "../../shared/arcade/pixel/sound";

function fight(cls: LittleFireSim["heroClass"]) {
  const sim = new LittleFireSim({ width: 480, height: 270, standalone: true });
  sim.standaloneSeed = 1;
  setupNight(sim, cls, 8, true);
  const bot = new Autopilot(), gate = new CueGate(), budget = new LoudnessBudget();
  const stats = { cls, requested: 0, duplicate: 0, rejected: 0, stolen: 0, below60: 0, peak: 0 };
  let active: (Voice & { end: number })[] = [];
  for (let frame = 0; frame < 7000 && sim.state === "play" && sim.day === 8; frame++) {
    bot.tick(sim);
    sim.step();
    const now = frame * 1000 / 60;
    active = active.filter(v => now < v.end);
    const centered = sim.events.map(event => ({ event, pan: 0, gain: 1 }));
    for (const { event, pan, gain } of [...centered, ...sim.soundCues]) {
      const tones = soundTakes(event)[0];
      if (!tones) continue;
      stats.requested++;
      if (!gate.allow(event, pan, now)) { stats.duplicate++; continue; }
      const priority = cuePriority(event);
      if (budget.admit(gain, now, priority, event) < .6) stats.below60++;
      if (active.length >= MAX_VOICES) {
        const victim = voiceToSteal(active, priority);
        if (!victim) { stats.rejected++; continue; }
        active.splice(active.indexOf(victim), 1);
        stats.stolen++;
      }
      active.push({ priority, started: now, end: now + 1000 * Math.max(...tones.map(t => t.at + t.d)) });
      stats.peak = Math.max(stats.peak, active.length);
    }
    sim.events.length = sim.soundCues.length = 0;
  }
  return stats;
}

console.table((["range", "magic", "melee", "keeper"] as const).map(fight));
