/**
 * Headless picture of a group in A Little Fire: two friends by the fire, one fallen.
 * As `cave`, `camp` or a realm, all three there instead; with `ask`, a friend asks to go somewhere.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/group-shot.ts out.png [phase=day|cave|camp|bifrost...] [map|ask] [480x270]
 */
import { writeFileSync } from "node:fs";
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { enterRealm, type RoomRealmId } from "@cairn/shared/arcade/little-fire/realm-start";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

const [out, phase = "day", extra, size = "480x270"] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
const sim = new LittleFireSim({ width, height, hud: NO_HUD, standalone: true });
sim.standaloneSeed = 1;
sim.startGame("range");
const friends = [sim.addPlayer("magic"), sim.addPlayer("melee")];
sim.storyCard = null;
const backend = new MemBackend();
const ren = new LittleFireRenderer(backend, sim);
const put = (b: { x: number; y: number; z: number }, x: number, y: number) => Object.assign(b, { x, y, z: sim.surfaceZ(x, y) });
const { together } = sim.trips;
if (["day", "dusk", "night"].includes(phase)) {
  if (phase !== "day") sim.setPhase(phase as "night");
  put(sim.hero, 0, 42); put(friends[0].body, -34, 30); put(friends[1].body, 38, 36);
} else {
  // Straight in: the vote is only drawn.
  sim.day = 13;
  sim.trips.together = (_plan, _holds, go) => go();
  if (phase === "cave") {
    sim.discoverCave();
    Object.assign(sim.hero, sim.caveEntrance!);
    sim.enterCave();
  } else enterRealm(sim, phase as RoomRealmId | "camp");
  sim.trips.together = together;
}
friends[1].body.yaw = 2;
sim.asPlayer(friends[1], () => { sim.hero.hp = 1; sim.strikeTree({ ...sim.trees[0] ?? { id: 0 }, x: sim.hero.x, y: sim.hero.y } as never); });
friends[1].lift = 90;
friends[0].body.hp = 60;
friends[0].steer.x = 0.4;
if (extra === "ask") {
  friends[1].fallen = friends[1].lift = 0;
  friends[1].body.hp = 50;
  sim.asPlayer(friends[0], () => sim.trips.together({ what: "CLIMB THE WORLD TREE", cost: "THE DREAM CAMP IS FREE" }, () => true, () => true));
}
if (extra === "map") sim.showMap = true;
for (let i = 0; i < 30; i++) { sim.step(); ren.draw(0); }
const { surface } = ren as unknown as { surface: MemSurface };
writeFileSync(out, encodePng(surface.W, surface.H, surface.buf));
console.log(`wrote ${out}`);
