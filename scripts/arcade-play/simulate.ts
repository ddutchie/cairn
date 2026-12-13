/**
 * Headless difficulty lab for A Little Fire. The isolated scenario starts at
 * dusk. The full-run mode earns and carries its own supplies and upgrades.
 *
 *   npm run arcade:sim -- [night=3] [class=all]
 *   npm run arcade:sim -- --run [nights=10] [class=all] [worlds=1]
 */
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot, playCaveFixture, playDay, playNight, type NightReport } from "@cairn/shared/arcade/little-fire/autopilot";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

function makeSim(world: number): LittleFireSim {
  if (standalone) {
    const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
    sim.standaloneSeed = world + 1;
    return sim;
  }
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

function playCave(sim: LittleFireSim, retreat: boolean): void {
  const { result, frames } = playCaveFixture(sim, retreat);
  console.log(`  cavern: ${result} · ${sim.hero.hp}/${sim.hero.maxHp} HP · ${(frames / 60).toFixed(1)}s`);
}

const args = process.argv.slice(2);
const standalone = args[0] === "--standalone";
if (standalone) args.shift();
const fullRun = args[0] === "--run";
if (fullRun) args.shift();
const night = Number(args[0] ?? (fullRun ? 10 : 3));
const clsArg = args[1] ?? "all";
const worlds = Number(args[2] ?? 1);
const caveMode = args[3] ?? "skip";
const classes: HeroClass[] = ["range", "magic", "melee", "keeper"];
if (!Number.isInteger(night) || night < 1 || !Number.isInteger(worlds) || worlds < 1 ||
    (!["skip", "retreat", "clear"].includes(caveMode) || (!fullRun && caveMode !== "skip")) ||
    (clsArg !== "all" && !classes.some(cls => cls === clsArg))) {
  throw new Error("Usage: arcade:sim -- [--standalone] [--run] [night] [all|range|magic|melee|keeper] [worlds] [skip|retreat|clear]");
}

for (let world = 0; world < worlds; world++) {
  if (standalone) console.log(`standalone seed ${world + 1}`);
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
      if (sim.day === 2 && caveMode !== "skip") playCave(sim, caveMode === "retreat");
      if (sim.state !== "play") break;
      const report = playDay(sim, bot);
      print(report, sim);
      if (!report.survived) break;
    }
  }
}
