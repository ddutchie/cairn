/** Straight into a World Tree realm, geared for the day: for tests and the native prototype. */
import { centerX, DREAM } from "./dream-camp";
import { equipFor } from "./loadout";
import type { HeroClass } from "./models";
import type { LittleFireSim } from "./sim";
import type { ROOM_REALMS } from "./systems/realms";

export type RoomRealmId = keyof typeof ROOM_REALMS;

/** A new run on `day`, in the valley with that day's gear. */
export function startOnDay(sim: LittleFireSim, day: number, hero: HeroClass = "melee"): void {
  sim.startGame(hero);
  sim.day = day;
  equipFor(sim, day, "par");
}

/** Hear a reached keeper out, and take the button that ends the visit. */
export function hearOut(sim: LittleFireSim): boolean {
  for (let i = 0; i < 120 && !(sim.realm?.rooms?.met && sim.realmSystem.prompt); i++) sim.step();
  if (!sim.realm?.rooms?.met || !sim.realmSystem.interact()) return false;
  sim.step();
  return true;
}

/** From the valley, on a day not yet spent, to just inside a realm with the ember it asks for; "camp" stops in the dream camp. */
export function enterRealm(sim: LittleFireSim, id: RoomRealmId | "camp"): boolean {
  const rs = sim.realmSystem;
  sim.fire.fuel = 90;
  if (id === "helheim") return rs.enterHelheim();
  Object.assign(sim.hero, rs.root!);
  if (!sim.climbWorldTree()) return false;
  if (id === "camp") return true;
  Object.assign(sim.hero, { x: DREAM.x - 20, y: DREAM.y, z: 0 });
  // A full lantern flares in Muspelheim's heat: one share is what the crossing asks for.
  for (let i = 0; i < (id === "muspelheim" ? 1 : 3); i++) rs.interact();
  switch (id) {
    case "svartalfheim": return rs.enterSvartalfheim();
    case "muspelheim": return rs.enterMuspelheim();
    case "jotunheim": return rs.enterJotunheim();
    case "niflheim": return rs.enterNiflheim();
    case "bifrost":
      // No arch: the bridge starts where the branch ends.
      Object.assign(sim.hero, { x: centerX(4), y: 4, z: 0 });
      sim.step();
      return !!sim.realm?.rooms;
  }
}
