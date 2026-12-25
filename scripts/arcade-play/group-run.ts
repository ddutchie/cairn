/**
 * Headless group run of A Little Fire: autopilots play every hero, from day 1.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/group-run.ts [days=4] [classes=range,melee] [worlds=3]
 */
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot } from "@cairn/shared/arcade/little-fire/autopilot";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

const days = Number(process.argv[2] ?? 4), classes = (process.argv[3] ?? "range,melee").split(",") as HeroClass[], worlds = Number(process.argv[4] ?? 3);
for (let world = 1; world <= worlds; world++) {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = world;
  sim.startGame(classes[0]);
  for (const cls of classes.slice(1)) sim.addPlayer(cls, new Autopilot());
  const bot = new Autopilot();
  let falls = 0, lifts = 0, peak = 0, worst = 0, ticks = 0, still = 0;
  const down = sim.players.map(() => false), took = new Map<number, number>();
  const start = performance.now();
  while (sim.state === "play" && sim.day < days && ticks < days * 9000) {
    const clock = sim.cycleTick;
    const at = performance.now();
    bot.tick(sim);
    sim.step();
    worst = Math.max(worst, performance.now() - at);
    ticks++;
    if (sim.cycleTick === clock) still++;
    sim.events.length = sim.soundCues.length = 0;
    peak = Math.max(peak, sim.enemies.length);
    sim.players.forEach((p, i) => {
      const fallen = p.fallen > 0;
      if (fallen && !down[i]) falls++;
      if (!fallen && down[i]) { lifts++; }
      if (fallen) took.set(i, (took.get(i) ?? 0) + 1);
      down[i] = fallen;
    });
  }
  const heroes = sim.players.map((p, i) => `${p.name} ${p.heroClass} ${Math.round(p.body.hp)}/${p.body.maxHp} ${p.body.wood}W ${p.weapon} down ${took.get(i) ?? 0}`).join(" · ");
  console.log(`world ${world}: ${sim.state === "play" ? "ALIVE" : sim.bannerText} day ${sim.day} · fire ${Math.round(sim.fire.fuel)}/${sim.fire.maxFuel} · ${sim.foesSlain} slain, ${peak} at once · ${falls} falls, ${lifts} up again · held ${still} ticks · ${((performance.now() - start) / ticks).toFixed(3)} ms a tick, worst ${worst.toFixed(1)}\n   ${heroes}`);
}
