/**
 * Headless trips of A Little Fire with a group: every hero is a bot, down the cavern
 * and through a realm and home, with the valley compared before and after. Also says what
 * deciding cost, and how long everyone stood about with nothing near to fight.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/group-trip.ts [where=cave,bifrost] [classes=range,melee] [worlds=3] [day=13] [from=1]
 */
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot, TripBot } from "@cairn/shared/arcade/little-fire/autopilot";
import { equipFor } from "@cairn/shared/arcade/little-fire/loadout";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { enterRealm, type RoomRealmId } from "@cairn/shared/arcade/little-fire/realm-start";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

const where = (process.argv[2] ?? "cave,bifrost").split(","), classes = (process.argv[3] ?? "range,melee").split(",") as HeroClass[];
const worlds = Number(process.argv[4] ?? 3), day = Number(process.argv[5] ?? 13), from = Number(process.argv[6] ?? 1);
for (const place of where) for (let world = from; world < from + worlds; world++) {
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
  let worst = 0, idle = 0, longest = 0, rest = 0;
  const spots = sim.players.map(p => ({ x: p.body.x, y: p.body.y }));
  const start = performance.now();
  // Nobody tarries by Hel's stair once every hero has their relic.
  const leave = () => {
    if (!sim.cave || !sim.players.every(p => p.finds.chestTaken) || sim.trips.ask) return false;
    if (!sim["takeLastWay"]()) sim.moveTarget = sim.cave.chest;
    return true;
  };
  // Given up on once nothing has happened for 40 s, or they have been in one room for two minutes.
  let entered = 0;
  while ((sim.cave || sim.realm) && longest < 40 && ticks - entered < 7200) {
    if (!lost && sim.heroFalling) lost = true;
    if (sim.realmSystem.helBargainOpen) sim.realmSystem.chooseHelBargain("keep");
    else if (!leave()) {
      const at = performance.now();
      bot.step(sim);
      worst = Math.max(worst, performance.now() - at);
    }
    sim.step();
    ticks++;
    // Every second: has anyone walked, or is anyone fighting?
    if (ticks % 60 === 0) {
      const busy = sim.players.some((p, i) => {
        const moved = Math.hypot(p.body.x - spots[i].x, p.body.y - spots[i].y) > 8;
        spots[i] = { x: p.body.x, y: p.body.y };
        return moved || p.fallen || sim.enemies.some(e => e.hp > 0 && Math.hypot(e.x - p.body.x, e.y - p.body.y) < 150);
      });
      rest = busy ? 0 : rest + 1;
      if (!busy) idle++;
      longest = Math.max(longest, rest);
    }
    const now = sim.cave ? sim.cave.index : sim.realm?.rooms?.reached ?? room;
    if (now !== room) entered = ticks;
    room = now;
    sim.events.length = sim.soundCues.length = 0;
    sim.players.forEach((p, i) => { if (p.fallen && !down[i]) falls++; down[i] = !!p.fallen; });
  }
  const stuck = sim.cave || sim.realm;
  const heroes = sim.players.map(p => `${p.name} ${Math.round(p.body.hp)}/${p.body.maxHp} at ${Math.round(p.body.x)},${Math.round(p.body.y)} relics ${p.relics.map(r => r.id).join("+") || "none"}`).join(" · ");
  console.log(`${place} world ${world}: ${stuck ? `STUCK in room ${room}` : lost ? `FELL in room ${room}` : "HOME"} after ${Math.round(ticks / 60)} s · ${falls} falls · valley ${valley() === before ? "as it was" : `${before} -> ${valley()}`} · ${((performance.now() - start) / ticks).toFixed(3)} ms a tick, bot at worst ${worst.toFixed(1)} · stood about ${idle} s, ${longest} at a time\n   ${heroes}`);
  if (stuck && sim.cave) {
    const { cave } = sim, at = (b: { x: number; y: number; z: number }) => `${Math.round(b.x)},${Math.round(b.y)},${Math.round(b.z)}`;
    console.log(`   cleared ${cave.cleared} open ${sim.cavePathOpen} · foes ${sim.enemies.filter(e => e.hp > 0).map(e => `${e.kind} ${Math.round(e.hp)} at ${at(e)}`).join(", ") || "none"}`);
    console.log(`   going ${sim.players.map(p => `${at(p.body)} -> ${p.moveTarget ? `${Math.round(p.moveTarget.x)},${Math.round(p.moveTarget.y)}` : "nowhere"}${p.finds.chestTaken ? " (has a relic)" : ""}`).join(" · ")}`);
    console.log(`   regions ${cave.regions.map((r, i) => `${i}:${r.name}@${Math.round(r.x)},${Math.round(r.origin)},${r.level}${r.keyId ? ` key ${r.keyId}` : ""}`).join(" ")}\n   gates ${cave.gates.map(g => `${g.regionIndex}>${g.toRegion}${g.lock ? ` lock ${g.lock} ${sim.hasCaveKey(g.lock)}` : ""}${g.openFromFar ? ` far ${g.unbarred}` : ""} ${sim.isCaveGateOpen(g) ? "open" : "shut"}`).join(" ")} · wards ${cave.wards.map((w, i) => w && `${i}:${w.lit}`).filter(Boolean).join(" ")} · sluice ${cave.sluice.index} ${cave.sluice.drained}`);
  }
}
