/**
 * Headless pictures of A Little Fire with two players at one screen, one after another on one sheet.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/couch-shot.ts out.png [640x360] [gamepad|remote|pointer] [cave|camp|bifrost...]
 *
 * With a place, only that place: side by side, apart, with a menu open, and further on; in a cavern, also its boss and chest, and a fall.
 */
import { writeFileSync } from "node:fs";
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { couch } from "@cairn/shared/arcade/little-fire/net/test-couch";
import { enterRealm, type RoomRealmId } from "@cairn/shared/arcade/little-fire/realm-start";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";

/** The margins the Apple TV app gives. */
const hudInsets = { ...NO_HUD, top: 6, bottom: 6, left: 10, right: 10, topLeft: 10, topRight: 10, bottomLeft: 10, bottomRight: 10 };
const [out, size = "640x360", hand = "gamepad", place] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
const game = couch(width, height);
const renderers = new Map<object, LittleFireRenderer>();
const rendererOf = (one: typeof game.first) => {
  let made = renderers.get(one);
  if (!made) {
    if (hand === "pointer") { one.sim.setControllerConnected("none"); one.sim.inputMode = "pointer"; } else one.sim.setControllerConnected(hand as "gamepad" | "remote");
    renderers.set(one, made = new LittleFireRenderer(new MemBackend(), one.sim));
    const renderer = made;
    one.resize = (w, h) => renderer.resize(w, h, hudInsets);
    one.layout();
  }
  return made;
};
const pixels = (renderer: LittleFireRenderer) => (renderer as unknown as { surface: MemSurface }).surface.buf;
const shots: Uint8ClampedArray[] = [];
const shot = (settle = 40) => {
  const { first, second } = game, one = rendererOf(first), two = second && rendererOf(second);
  for (let i = 0; i < settle; i++) { first.sim.t++; one.draw(0); if (second) { second.sim.t++; if (!two!.wordsOnly) two!.draw(0); } }
  const picture = new Uint8ClampedArray(width * height * 4), left = pixels(one), half = width / 2;
  const across = left.length / height / 4;
  for (let y = 0; y < height; y++) picture.set(left.subarray(y * across * 4, (y + 1) * across * 4), y * width * 4);
  if (two && game.view !== "whole") {
    const right = pixels(two);
    // The second copy's words go over the first one's world.
    if (two.wordsOnly) {
      for (let y = 0; y < height; y++) right.set(picture.subarray((y * width + half) * 4, (y + 1) * width * 4), y * half * 4);
      two.draw(0);
    }
    for (let y = 0; y < height; y++) picture.set(right.subarray(y * half * 4, (y + 1) * half * 4), (y * width + half) * 4);
  }
  shots.push(picture);
};
const press = (one: typeof game.first, code: string) => { one.sim.setKey(code, true); game.pass(0.05); one.sim.setKey(code, false); game.pass(0.1); };

const { sim } = game.first;
if (place) {
  game.begin();
  sim.day = 13; game.pass(0.5);
  const { together } = sim.trips;
  sim.trips.together = (_plan, _holds, go) => go();
  if (place === "cave") {
    (sim as unknown as { discoverCave(): void }).discoverCave();
    const door = sim.caveEntrance!;
    game.put([door.x, door.y + 10], [door.x + 12, door.y + 14]);
    sim.enterCave();
  } else if (!enterRealm(sim, place as RoomRealmId | "camp")) throw Error(`${place} closed`);
  sim.trips.together = together;
  const calm = (seconds: number) => { for (const { body } of sim.players) body.hp = body.maxHp; game.pass(seconds); };
  /** Both to somewhere they can stand, `ahead` of here and `apart` from each other. */
  const go = (ahead: number, apart: number) => {
    const { x, y } = sim.hero;
    sim.players.forEach(({ body }, i) => {
      const side = i ? apart / 2 : -apart / 2;
      let best = { x, y }, least = Infinity;
      for (let dx = -240; dx <= 240; dx += 6) for (let dy = -60; dy <= 60; dy += 6) {
        const at = { x: x + dx, y: y + ahead + dy }, off = Math.hypot(dx - side, dy);
        if (off < least && sim.canWalkTo(at.x, at.y, false)) { best = at; least = off; }
      }
      Object.assign(body, best, { z: sim.surfaceZ(best.x, best.y) });
    });
    calm(2.2);
  };
  calm(2.2); shot(12);
  go(60, 60); shot(12);
  press(game.first, "KeyC"); shot(4);
  press(game.first, "Escape");
  go(90, 130); shot(12);
  go(120, 260); shot(12);
  go(120, 30); shot(12);
  if (place === "cave") {
    // The boss, its chest with one of them at it, one climbing well above the other, and a fall.
    const cave = sim.cave!, end = cave.regions[cave.regions.length - 1];
    const stand = (...spots: [number, number][]) => { game.put(...spots); calm(1); };
    sim.enemies = [];
    cave.index = cave.regions.length - 1;
    (sim as unknown as { startCaveEncounter(): void }).startCaveEncounter();
    stand([end.x - 40, end.origin], [end.x + 30, end.origin - 10]); shot(12);
    for (const foe of sim.enemies) foe.hp = 0;
    calm(3);
    const { x, y } = cave.chest;
    stand([x, y - 6], [x, y - 30]); shot(12);
    stand([x, y - 30], [x, y - 6]); shot(12);
    if (sim.cave) {
      game.put([x, y - 40], [x, y - 20]); sim.players[0].body.z += 60; game.pass(0.1); shot(1);
      (sim as unknown as { endRun(reason: string, focus: string): void }).endRun("YOU FELL", "hero"); game.pass(0.4); shot(1);
      game.pass(4); shot(12);
    }
  }
} else {
  rendererOf(game.first);
  game.first.seat.hear({ type: "couch", is: "waiting", button: "A" }); game.pass(0.2); shot();
  game.first.seat.hear({ type: "couch", is: "knock" }); game.pass(1); rendererOf(game.second);
  game.second.fellowship.setReady(true); game.pass(1); shot();
  game.begin();
  // The first morning's card.
  game.put([-60, 70], [70, 40]); game.pass(2); shot();
  press(game.first, "KeyC"); shot();
  press(game.second, "KeyC"); shot();
  press(game.first, "KeyC"); press(game.second, "Tab"); shot();
  press(game.second, "Escape");
  const npc = game.first.sim.npcs[0];
  game.put([npc.fireX - 14, npc.fireY + 16], [npc.fireX + 40, npc.fireY + 20]); game.pass(1);
  game.first.sim.players.forEach(p => { p.body.wood = 6; }); game.pass(0.5); shot();
  press(game.second, "KeyE"); game.pass(0.5); shot();
  press(game.second, "Escape");
  game.first.sim.felag!.callOut(); game.second.sim.felag!.callOut(); game.pass(0.1); shot();
  press(game.first, "Escape"); press(game.second, "Escape");
  game.put([-280, 60], [280, 60]); game.pass(2); shot();
  press(game.second, "KeyC"); shot();
  press(game.second, "Escape");
  // A trip: asked at the door, then in the cavern.
  sim.day = 3;
  (sim as unknown as { discoverCave(): void }).discoverCave();
  const door = sim.caveEntrance!;
  game.put([door.x, door.y + 10], [door.x + 12, door.y + 14]); game.pass(2);
  sim.enterCave(); game.pass(1); shot();
  game.second.sim.trips.answer(true); game.pass(8); shot();
  const ending = sim as unknown as { endRun(reason: string, focus: string): void };
  // In a cavern this only sends them home.
  ending.endRun("THE FIRE WENT OUT", "fire"); game.pass(8); shot();
  ending.endRun("THE FIRE WENT OUT", "fire"); game.pass(2); shot();
}

const columns = 2, rows = Math.ceil(shots.length / columns), line = width * 4;
const sheet = new Uint8ClampedArray(columns * rows * line * height);
shots.forEach((picture, i) => {
  const left = (i % columns) * line, top = Math.floor(i / columns) * height;
  for (let y = 0; y < height; y++) sheet.set(picture.subarray(y * line, (y + 1) * line), (top + y) * columns * line + left);
});
writeFileSync(out, encodePng(columns * width, rows * height, sheet));
console.log(`wrote ${out}: ${game.views.join(" ")}`);
