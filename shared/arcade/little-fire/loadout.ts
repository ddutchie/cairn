/** The gear a run would carry by a given day, for playing one part of it on its own. */
import { HEARTHPLATE_DAY, TRAILCOAT_DAY } from "./equipment";
import { relicOffer, takeRelic } from "./relics";
import type { LittleFireSim } from "./sim";

export type GearTier = "lean" | "par" | "strong";

/** Gear a run could have by `day` at each tier. */
export function equipFor(sim: LittleFireSim, day: number, tier: GearTier, world = 0): void {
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
