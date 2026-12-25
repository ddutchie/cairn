/**
 * Headless trips of A Little Fire with a group: every hero is a bot, down the cavern
 * and through a realm and home, with the valley compared before and after.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/group-trip.ts [where=cave,bifrost] [classes=range,melee] [worlds=3] [day=13]
 */
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot, TripBot } from "@cairn/shared/arcade/little-fire/autopilot";
import { equipFor } from "@cairn/shared/arcade/little-fire/loadout";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { enterRealm, type RoomRealmId } from "@cairn/shared/arcade/little-fire/realm-start";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

const where = (process.argv[2] ?? "cave,bifrost").split(","), classes = (process.argv[3] ?? "range,melee").split(",") as HeroClass[];
const worlds = Number(process.argv[4] ?? 3), day = Number(process.argv[5] ?? 13);
for (const place of where) for (let world = 1; world <= worlds; world++) {
  const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
  sim.standaloneSeed = world;
  sim.startGame(classes[0]);
  sim.day = day;
  for (const cls of classes.slice(1)) sim.addPlayer(cls, new Autopilot());
  sim["eachPlayer"](() => equipFor(sim, day, "par"));
  sim.storyCard = null;
  sim.fire.fuel = 90;
  const valley = () => JSON.stringify([sim.cycleTick, sim.day, sim.phase, sim.trees.length, sim.enemies.length, sim.drops.length, sim.t, sim.animT]);
  let before = "";
  if (place === "cave") {
    sim.discoverCave();
    before = valley();
    Object.assign(sim.hero, sim.caveEntrance!);
    if (!sim.enterCave()) throw Error("Cave closed");
    for (let i = 0; i < 1200 && !sim.cave; i++) { before = valley(); sim.step(); }
  } else {
    before = valley();
    // Straight to the realm's door: the vote has its own tests.
    const ask = sim.trips.together.bind(sim.trips);
    sim.trips.together = (_plan, _holds, go) => go();
    if (!enterRealm(sim, place as RoomRealmId)) throw Error(`${place} closed`);
    sim.trips.together = ask;
  }
  const bot = new TripBot();
  let ticks = 0, falls = 0, lost = false, room = 0;
  const down = sim.players.map(() => false);
  const start = performance.now();
  // Nobody tarries by Hel's stair once every hero has their relic.
  const leave = () => sim.players.every(p => p.finds.chestTaken) && !sim.trips.ask && sim["takeLastWay"]();
  while ((sim.cave || sim.realm) && ticks < 60 * 420) {
    if (!lost && sim.heroFalling) lost = true;
    if (sim.realmSystem.helBargainOpen) sim.realmSystem.chooseHelBargain("keep");
    else if (!leave()) bot.step(sim);
    sim.step();
    ticks++;
    room = sim.cave ? sim.cave.index : sim.realm?.rooms?.reached ?? room;
    sim.events.length = sim.soundCues.length = 0;
    sim.players.forEach((p, i) => { if (p.fallen && !down[i]) falls++; down[i] = !!p.fallen; });
  }
  const stuck = sim.cave || sim.realm;
  const heroes = sim.players.map(p => `${p.name} ${Math.round(p.body.hp)}/${p.body.maxHp} at ${Math.round(p.body.x)},${Math.round(p.body.y)} relics ${p.relics.map(r => r.id).join("+") || "none"}`).join(" · ");
  console.log(`${place} world ${world}: ${stuck ? `STUCK in room ${room}` : lost ? `FELL in room ${room}` : "HOME"} after ${Math.round(ticks / 60)} s · ${falls} falls · valley ${valley() === before ? "as it was" : `${before} -> ${valley()}`} · ${((performance.now() - start) / ticks).toFixed(3)} ms a tick\n   ${heroes}`);
}
