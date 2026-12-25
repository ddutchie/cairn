/**
 * A Little Fire with friends over a pretend connection, in one process: bots
 * play every hero, each through its own device's copy of the world.
 *
 *   npm run arcade:net -- [world] [day] [minutes] [cave|bifrost|niflheim|...]
 */
import { Autopilot, TripBot } from "../../shared/arcade/little-fire/autopilot";
import { equipFor } from "../../shared/arcade/little-fire/loadout";
import type { HeroClass } from "../../shared/arcade/little-fire/models";
import { differences, netGame, picture } from "../../shared/arcade/little-fire/net/test-game";
import { enterRealm, type RoomRealmId } from "../../shared/arcade/little-fire/realm-start";
import type { LittleFireSim } from "../../shared/arcade/little-fire/sim";

const [world = "1", day = "1", minutes = "3", where] = process.argv.slice(2);
const classes: HeroClass[] = ["range", "magic", "melee"];
const game = netGame(classes, { seed: Number(world) }), { hostSim, guests, net } = game;
hostSim.day = Number(day);
const player = () => {
  const valley = new Autopilot(), trip = new TripBot();
  return (sim: LittleFireSim) => {
    const { ask } = sim.trips;
    if (ask && !ask.yes.has(sim.local)) sim.trips.answer(true);
    // The last to join asks to go home, so a guest's question is played too.
    if (sim.cave && !ask && sim.local === sim.players.at(-1) && sim.players.every(p => p.finds.chestTaken)) sim["takeLastWay"]();
    if (sim.realmSystem.helBargainOpen) sim.realmSystem.chooseHelBargain("keep");
    else if (!sim.cave && !sim.realm) valley.tick(sim);
    else if (sim.storyCard && sim.storyCardReady) sim.dismissStoryCard();
    else trip.step(sim);
  };
};
const hostBot = player();
for (const guest of guests) guest.before = player();
if (where) {
  hostSim["eachPlayer"](() => equipFor(hostSim, hostSim.day, "par"));
  hostSim.storyCard = null;
  hostSim.fire.fuel = 90;
  game.run(120);
  if (where === "cave") {
    hostSim.discoverCave();
    Object.assign(hostSim.hero, hostSim.caveEntrance!);
    hostSim.enterCave();
    game.run(1200, () => { for (const { sim } of guests) if (sim.trips.ask && !sim.trips.ask.yes.has(sim.local)) sim.trips.answer(true); });
  } else {
    const ask = hostSim.trips.together;
    hostSim.trips.together = (_plan, _holds, go) => go();
    if (!enterRealm(hostSim, where as RoomRealmId)) throw Error(`${where} closed`);
    hostSim.trips.together = ask;
  }
  game.run(60);
}
const away = () => !!hostSim.cave || !!hostSim.realm;
if (where && !away()) throw Error("nobody went");

const off: number[] = [];
let spent = 0, done = 0, worstMs = 0;
const ticks = Math.round(Number(minutes) * 3600);
const inStep = () => guests.map(({ sim }) => differences(picture(hostSim), picture(sim)));
const say = (when: string) => { for (const found of inStep()) console.log(`${when}: differs in ${found.length}`, found.slice(0, 25)); };
for (; done < ticks && hostSim.state === "play" && (!where || away()); done += 30) {
  const from = performance.now();
  game.run(30, () => {
    hostBot(hostSim);
    guests.forEach(({ sim }, i) => {
      const a = sim.local.body, b = hostSim.players[i + 1].body;
      off.push(Math.hypot(a.x - b.x, a.y - b.y));
    });
  });
  const took = performance.now() - from;
  spent += took;
  worstMs = Math.max(worstMs, took / 30);
  if (where && done && done % 3600 === 0) { game.settle(); say(`${where} at ${done / 3600} min`); }
}
game.settle();
off.sort((a, b) => a - b);
const at = (share: number) => off[Math.floor((off.length - 1) * share)].toFixed(1);
const seconds = net.now / 1000;
console.log(`world ${world}${where ? ` ${where} ${away() ? "STUCK" : "home"}` : ""}: ${hostSim.state} day ${hostSim.day}, ${hostSim.foesSlain} foes, ${hostSim.treesChopped} trees, score ${hostSim.score}, after ${Math.round(done / 60)} s, ${(spent / done).toFixed(2)} ms a tick for all three, ${worstMs.toFixed(2)} in the worst half second`);
console.log(`own hero off the host's by ${at(0.5)} usually, ${at(0.95)} at 95%, ${at(1)} at most`);
console.log(`sent: ${(net.sent.sureChars / seconds / 1000).toFixed(1)} KB/s sure, ${(net.sent.quickChars / seconds / 1000).toFixed(1)} KB/s quick, largest ${net.sent.largest}`);
say("at the end");
if (where && away()) {
  for (const sim of [hostSim, ...guests.map(g => g.sim)]) {
    const { cave } = sim;
    console.log(`room ${cave?.index ?? sim.realm?.rooms?.reached}, cleared ${[...sim.caveMode.clearedRegions]}, foes ${sim.enemies.map(e => `${e.kind}@${Math.round(e.x)},${Math.round(e.y)}`).join(" ")}, chest ${cave && Math.round(cave.chest.x)},${cave && Math.round(cave.chest.y)}: ${sim.players.map(p => `${Math.round(p.body.x)},${Math.round(p.body.y)},${Math.round(p.body.z)}${p.fallen ? " down" : ""}${p.finds.chestTaken ? " chosen" : ""}`).join(" | ")}`);
  }
}
