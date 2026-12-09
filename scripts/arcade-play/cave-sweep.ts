/**
 * Cavern difficulty sweep for A Little Fire. For each day and gear tier it
 * equips the hero as a run would be by then (hero level, camp crafts, armour,
 * forged weapon, relics), sends the cave bot through freshly seeded caverns,
 * and reports how much health the hero has left at each point of the descent.
 *
 *   npm run arcade:cave-sweep -- [days=1-9] [class=all] [seeds=4] [tiers=lean,par,strong] [--runs]
 *
 * The bot fights well and never panics, so read the numbers as a floor on how
 * easy a cavern is: if the bot reaches the boss near full health, a player will too.
 */
import { HEARTHPLATE_DAY, TRAILCOAT_DAY } from "../../shared/arcade/little-fire/equipment";
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { caveBotStep } from "@cairn/shared/arcade/little-fire/autopilot";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { relicOffer, takeRelic } from "@cairn/shared/arcade/little-fire/relics";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

type Tier = "lean" | "par" | "strong";

interface RunReport {
  result: "cleared" | "fell" | "timed out";
  /** Health share when the hero stepped into the boss chamber (null if never reached). */
  atBoss: number | null;
  /** Lowest health share anywhere in the run. */
  low: number;
  /** Health share at the end (0 when fallen). */
  end: number;
  /** Health share lost in each chamber fought, by visit order. */
  lostByRoom: number[];
  seconds: number;
  foes: number;
  /** Where a timed-out run stalled. */
  stuck?: string;
}

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  if (i < 0) return false;
  args.splice(i, 1);
  return true;
};
const showRuns = flag("--runs");
const [dayArg = "1-9", clsArg = "all", seedArg = "4", tierArg = "lean,par,strong"] = args;
const dayRange = dayArg.split("-").map(Number);
const days = dayRange.length === 2
  ? Array.from({ length: dayRange[1] - dayRange[0] + 1 }, (_, i) => dayRange[0] + i)
  : dayArg.split(",").map(Number);
const classes: HeroClass[] = clsArg === "all" ? ["range", "magic", "melee"] : [clsArg as HeroClass];
const seeds = Number(seedArg);
const tiers = tierArg.split(",") as Tier[];
if (days.some(d => !Number.isInteger(d) || d < 1) || !Number.isInteger(seeds) || seeds < 1 ||
  tiers.some(t => !["lean", "par", "strong"].includes(t))) {
  throw new Error("Usage: arcade:cave-sweep -- [days=1-9|1,3,5] [all|range|magic|melee] [seeds] [lean,par,strong] [--runs]");
}

/** Gear a run could have by `day` at each tier. */
function equip(sim: LittleFireSim, day: number, tier: Tier, world: number): void {
  sim.day = day;
  sim.nightsSurvived = day - 1;
  const crafts = tier === "lean" ? 0 : tier === "par" ? Math.floor(day / 3) : Math.floor(day / 2) + 1;
  for (const npc of sim.npcs) npc.level = Math.min(npc.maxLevel, crafts);
  if (tier !== "lean" && day >= TRAILCOAT_DAY) sim.armor = tier === "strong" && day >= HEARTHPLATE_DAY ? "hearthplate" : "trailcoat";
  if ((tier === "par" && day >= 4) || (tier === "strong" && day >= 3)) {
    sim.hasForgedWeapon = true;
    sim.weapon = "forge";
  }
  // One relic per cavern cleared before today (every day at strong, every other day at par), up to the three carried.
  const relicCount = tier === "lean" ? 0 : tier === "par" ? Math.floor((day - 1) / 2) : day - 1;
  for (let i = 0; i < relicCount; i++) {
    const offer = relicOffer((world * 7919 + day * 131 + i) >>> 0, sim.heroClass, sim.relics, false);
    // Take the class relic first, then whichever stacks onto one already carried, then the first offered.
    const pick = offer.find(id => sim.relics.some(r => r.id === id)) ?? offer[0];
    const next = pick ? takeRelic(sim.relics, pick, sim.relics.length >= 3 ? 0 : undefined) : null;
    if (next) sim.relics = next;
  }
  sim.syncUpgradeStats();
  sim.hero.hp = sim.hero.maxHp;
}

function runCave(cls: HeroClass, day: number, tier: Tier, world: number): RunReport {
  const projects = DEMO_ARCADE_PROJECTS.map(p => ({ ...p, id: `${p.id}-sweep-${world}` }));
  const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects });
  sim.startGame(cls);
  equip(sim, day, tier, world);
  sim.discoverCave();
  const mouth = sim.caveEntrance;
  if (!mouth) throw new Error("No walkable cavern entrance");
  Object.assign(sim.hero, mouth);
  if (!sim.enterCave()) throw new Error("Could not enter the cavern");
  const cave = sim.cave!;
  const bossRoom = cave.regions.length - 1;
  const share = () => sim.hero.hp / sim.hero.maxHp;
  let low = 1, atBoss: number | null = null, room = cave.index, roomStart = share();
  const lostByRoom: number[] = [];
  const seen = new Set<number>();
  let foes = 0;
  let result: RunReport["result"] = "timed out";
  let frame = 0;
  for (; frame < 36000 && sim.state === "play"; frame++) {
    if (!sim.cave) {
      result = "fell";
      break;
    }
    if (sim.caveGearOpen) { sim.chooseCaveReward(sim.caveGearOffer.length); continue; }
    if (sim.caveChestOpen) {
      result = "cleared";
      break;
    }
    caveBotStep(sim);
    sim.step();
    for (const e of sim.enemies) if (!seen.has(e.id)) {
      seen.add(e.id);
      foes++;
    }
    if (!sim.cave) continue;
    low = Math.min(low, share());
    if (sim.cave.index !== room) {
      lostByRoom.push(Math.max(0, roomStart - share()));
      room = sim.cave.index;
      roomStart = share();
      if (room === bossRoom && atBoss === null) atBoss = share();
    }
  }
  // A fall ends the cave and restores the surface health, so the fatal room cost all the health it started with.
  lostByRoom.push(result === "fell" ? roomStart : Math.max(0, roomStart - share()));
  const stuck = result === "timed out" && sim.cave
    ? `${sim.cave.regions[sim.cave.index].name}${sim.cave.shaft?.index === sim.cave.index ? " (shaft)" : ""}`
      + ` at ${Math.round(sim.hero.x)},${Math.round(sim.hero.y)},${Math.round(sim.hero.z)} · ${sim.enemies.filter(e => e.hp > 0).length} foes left`
      + sim.enemies.filter(e => e.hp > 0).map(e => ` ${e.kind}@${Math.round(e.x)},${Math.round(e.y)},${Math.round(e.z)}`).join("")
    : undefined;
  return {
    stuck,
    result, atBoss, low: result === "fell" ? 0 : low, end: result === "fell" ? 0 : share(),
    lostByRoom, seconds: frame / 60, foes,
  };
}

const pct = (v: number | null) => v === null ? "  -" : `${Math.round(v * 100)}`.padStart(3);
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;

console.log(`cavern sweep · ${seeds} cavern(s) per cell · health shown as % of max`);
console.log("day tier    class   clear fell  boss%  low%  end%  worst-room%  foes  time");
for (const day of days) {
  for (const tier of tiers) {
    for (const cls of classes) {
      const runs: RunReport[] = [];
      for (let world = 0; world < seeds; world++) {
        const run = runCave(cls, day, tier, world);
        runs.push(run);
        if (showRuns) {
          console.log(`    world ${world}: ${run.result.padEnd(9)} boss ${pct(run.atBoss)} low ${pct(run.low)} end ${pct(run.end)}`
            + ` rooms ${run.lostByRoom.map(v => pct(v).trim()).join("/")} · ${run.foes} foes · ${run.seconds.toFixed(0)}s`
            + (run.stuck ? ` · stuck in ${run.stuck}` : ""));
        }
      }
      const cleared = runs.filter(r => r.result === "cleared").length;
      const fell = runs.filter(r => r.result === "fell").length;
      const reached = runs.filter(r => r.atBoss !== null).map(r => r.atBoss!);
      const worst = mean(runs.map(r => Math.max(0, ...r.lostByRoom)));
      console.log(`${String(day).padStart(3)} ${tier.padEnd(7)} ${cls.padEnd(7)} ${`${cleared}/${runs.length}`.padEnd(5)} ${String(fell).padEnd(5)}`
        + ` ${pct(reached.length ? mean(reached) : null)}   ${pct(mean(runs.map(r => r.low)))}   ${pct(mean(runs.map(r => r.end)))}`
        + `   ${pct(worst)}         ${Math.round(mean(runs.map(r => r.foes))).toString().padStart(3)}  ${mean(runs.map(r => r.seconds)).toFixed(0)}s`);
    }
  }
}
