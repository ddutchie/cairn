/**
 * Headless difficulty lab for A Little Fire: plays scripted nights with the
 * shared Autopilot and reports survival margins, so tuning is measured, not
 * guessed. Runs in node (pure sim, no backend):
 *
 *   npm run arcade:sim -- [night=3] [class=all]
 */
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { playNight, type NightReport } from "@cairn/shared/arcade/little-fire/autopilot";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

function verdict(r: NightReport): string {
  if (!r.survived) return "DIED      ";
  const hpFrac = r.minHp / r.maxHp;
  const fuelFrac = r.minFuel / r.maxFuel;
  if (hpFrac > 0.6 && fuelFrac > 0.5) return "comfortable";
  if (hpFrac > 0.3 && fuelFrac > 0.25) return "tough-but-fair";
  return "near-death ";
}

const nightArg = Number(process.argv[2] ?? 3);
const classArg = process.argv[3] ?? "all";
const classes: HeroClass[] = classArg === "all" ? ["range", "magic", "melee"] : [classArg as HeroClass];
const upgraded = nightArg >= 3;

console.log(`night ${nightArg} ${upgraded ? "(fully upgraded + 2 torches)" : "(no upgrades)"} — autopilot guard/kiting`);
console.log("class  result        minHP      minFuel  kills slams boss     atk end");
for (const cls of classes) {
  const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
  const r = playNight(sim, cls, nightArg, upgraded);
  const hp = `${r.minHp}/${r.maxHp}`.padEnd(11);
  const fuel = `${r.minFuel}/${r.maxFuel}`.padEnd(9);
  console.log(`${cls.padEnd(6)} ${verdict(r)} ${hp} ${fuel} ${String(r.kills).padEnd(5)} ${String(r.slams).padEnd(5)} ${r.boss.padEnd(8)} ${r.maxAttackers}   ${r.endState}`);
}
