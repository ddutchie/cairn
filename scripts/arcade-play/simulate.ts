/**
 * Headless difficulty lab for A Little Fire. The isolated scenario starts at
 * dusk. The full-run mode earns and carries its own supplies and upgrades.
 *
 *   npm run arcade:sim -- [night=3] [class=all]
 *   npm run arcade:sim -- --run [nights=10] [class=all] [worlds=1]
 */
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot, caveTravelTarget, playDay, playNight, type NightReport } from "@cairn/shared/arcade/little-fire/autopilot";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

function makeSim(world: number): LittleFireSim {
  const projects = world === 0 ? DEMO_ARCADE_PROJECTS : DEMO_ARCADE_PROJECTS.map(p => ({ ...p, id: `${p.id}-world-${world}` }));
  return new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects });
}

function print(r: NightReport, sim: LittleFireSim): void {
  const hp = `${r.minHp}/${r.maxHp}`.padEnd(9);
  const fuel = `${r.minFuel}/${r.maxFuel}`.padEnd(9);
  const supplies = r.nightfall ? `${r.nightfall.wood}W/${r.nightfall.torches}T` : "-";
  const gear = `${sim.weapon}/${sim.armor}`;
  const crafts = sim.npcs.map(n => n.level).join("/");
  const boons = Object.values(sim.boons).reduce((a, b) => a + b, 0);
  console.log(`${r.cls.padEnd(6)} ${String(r.day).padStart(3)}  ${hp} ${fuel} ${String(r.kills).padEnd(5)} ${String(r.slams).padEnd(5)} ${r.boss.padEnd(8)} ${String(r.maxAttackers).padEnd(3)} ${r.upgrades}/${r.topUps}       ${crafts} ${boons}  L${sim.heroLevel} ${gear.padEnd(20)} ${supplies} > ${sim.hero.wood}W  ${r.endState}`);
}

// Travel is deliberately skipped here so the comparison isolates combat and loot.
function playCaveFixture(sim: LittleFireSim, retreat: boolean): void {
  sim.discoverCave();
  const mouth = sim.caveEntrance;
  if (!mouth) throw new Error("No walkable cavern entrance");
  const previous = { x: sim.hero.x, y: sim.hero.y, z: sim.hero.z };
  Object.assign(sim.hero, mouth);
  if (!sim.enterCave()) throw new Error("Could not enter the cavern");
  let frame = 0;
  let result = "timed out";
  for (; frame < 36000 && sim.cave && sim.state === "play"; frame++) {
    if (sim.caveChestOpen) {
      if (sim.chooseCaveReward(0)) result = sim.caveReward!.name;
      break;
    }
    if (retreat && sim.cave.cleared) {
      sim.leaveCave();
      result = "retreated";
      break;
    }
    if (sim.canDrainCaveLake) sim.performAction();
    // The nearest foe; the hero's tap-to-move route finds the way round cliffs.
    let foe: (typeof sim.enemies)[number] | undefined;
    for (const e of sim.enemies) {
      if (e.hp > 0 && (!foe || Math.hypot(e.x - sim.hero.x, e.y - sim.hero.y) < Math.hypot(foe.x - sim.hero.x, foe.y - sim.hero.y))) foe = e;
    }
    if (!foe) {
      sim.moveTarget = caveTravelTarget(sim);
    } else {
      const dx = foe.x - sim.hero.x;
      const dy = foe.y - sim.hero.y;
      const dist = Math.hypot(dx, dy) || 1;
      const minimum = foe.slamWindup ? 85 : sim.heroClass === "melee" ? 0 : 44;
      // Keep closing while rock blocks the shot, as a player would step round it.
      const sighted = (sim as unknown as { hasClearAttackLine(x: number, y: number): boolean }).hasClearAttackLine(foe.x, foe.y);
      const direction = dist < minimum ? -1 : dist > sim.heroAttackRange * 0.88 || !sighted ? 1 : 0;
      sim.moveTarget = direction > 0 ? { x: foe.x, y: foe.y }
        : direction < 0 ? { x: sim.hero.x - 24 * dx / dist, y: sim.hero.y - 24 * dy / dist }
        : null;
    }
    sim.step();
    if (!sim.cave) result = "defeated";
  }
  if (sim.cave && result === "timed out") {
    const region = sim.cave.regions[sim.cave.index];
    result += ` in ${region.name}`;
  }
  console.log(`  cavern: ${result} · ${sim.hero.hp}/${sim.hero.maxHp} HP · ${(frame / 60).toFixed(1)}s`);
  if (sim.state === "play") {
    sim.leaveCave();
    Object.assign(sim.hero, previous);
  }
}

const args = process.argv.slice(2);
const fullRun = args[0] === "--run";
if (fullRun) args.shift();
const night = Number(args[0] ?? (fullRun ? 10 : 3));
const clsArg = args[1] ?? "all";
const worlds = Number(args[2] ?? 1);
const caveMode = args[3] ?? "skip";
const classes: HeroClass[] = ["range", "magic", "melee"];
if (!Number.isInteger(night) || night < 1 || !Number.isInteger(worlds) || worlds < 1 ||
    (!["skip", "retreat", "clear"].includes(caveMode) || (!fullRun && caveMode !== "skip")) ||
    (clsArg !== "all" && !classes.some(cls => cls === clsArg))) {
  throw new Error("Usage: arcade:sim -- [--run] [night] [all|range|magic|melee] [worlds] [skip|retreat|clear]");
}

for (let world = 0; world < worlds; world++) {
  console.log(fullRun ? `continuous run through night ${night} · world ${world + 1}` : `night ${night} dusk fixture · world ${world + 1}`);
  console.log("class  day  minHP     minFuel   kills slams titan    atk up/topup  crafts boons level gear                 supplies    result");
  for (const cls of classes.filter(cls => clsArg === "all" || cls === clsArg)) {
    const sim = makeSim(world);
    if (!fullRun) {
      print(playNight(sim, cls, night, night >= 3), sim);
      continue;
    }
    const bot = new Autopilot();
    sim.startGame(cls);
    while (sim.state === "play" && sim.day <= night) {
      if (sim.day === 2 && caveMode !== "skip") playCaveFixture(sim, caveMode === "retreat");
      if (sim.state !== "play") break;
      const report = playDay(sim, bot);
      print(report, sim);
      if (!report.survived) break;
    }
  }
}
