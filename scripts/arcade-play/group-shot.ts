/**
 * Headless picture of a group in A Little Fire: two friends by the fire, one fallen.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/group-shot.ts out.png [phase=day] [map]
 */
import { writeFileSync } from "node:fs";
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

const [out, phase = "day", map] = process.argv.slice(2);
const sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
sim.standaloneSeed = 1;
sim.startGame("range");
const friends = [sim.addPlayer("magic"), sim.addPlayer("melee")];
if (phase !== "day") sim.setPhase(phase as "night");
sim.storyCard = null;
const backend = new MemBackend();
const ren = new LittleFireRenderer(backend, sim);
const put = (b: { x: number; y: number; z: number }, x: number, y: number) => Object.assign(b, { x, y, z: sim.surfaceZ(x, y) });
put(sim.hero, 0, 42); put(friends[0].body, -34, 30); put(friends[1].body, 38, 36);
friends[1].body.yaw = 2;
sim.asPlayer(friends[1], () => { sim.hero.hp = 1; sim.strikeTree({ ...sim.trees[0], x: sim.hero.x, y: sim.hero.y }); });
friends[1].lift = 90;
friends[0].body.hp = 60;
friends[0].steer.x = 0.4;
if (map) sim.showMap = true;
for (let i = 0; i < 30; i++) { sim.step(); ren.draw(0); }
const { surface } = ren as unknown as { surface: MemSurface };
writeFileSync(out, encodePng(surface.W, surface.H, surface.buf));
console.log(`wrote ${out}`);
