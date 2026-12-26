/**
 * Headless pictures of the title's demo: every scene at a third and at two thirds of its time, one row each.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/attract-shot.ts out.png [320x180] [scene numbers=0,1,...]
 */
import { writeFileSync } from "node:fs";
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { AttractMode, IDLE_TICKS, SCENES, SCENE_TICKS } from "@cairn/shared/arcade/little-fire/attract";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

const [out, size = "320x180", only] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
const wanted = only ? only.split(",").map(Number) : SCENES.map((_, i) => i);
const shots: Uint8ClampedArray[] = [];
const sim = new LittleFireSim({ width, height });
sim.attract = new AttractMode();
const renderer = new LittleFireRenderer(new MemBackend(), sim);
const draw = () => { for (let i = 0; i < 30; i++) { sim.step(); renderer.draw(0); } };
for (let i = 0; i < IDLE_TICKS; i++) sim.step();
SCENES.forEach((scene, n) => {
  let ticks = 0, slowest = 0;
  const pass = (to: number) => { for (; ticks < to; ticks++) { const t = performance.now(); sim.step(); slowest = Math.max(slowest, performance.now() - t); } };
  for (const part of [1 / 3, 2 / 3]) {
    pass(Math.floor(SCENE_TICKS * part));
    if (!wanted.includes(n)) continue;
    draw();
    ticks += 30;
    shots.push(new Uint8ClampedArray((renderer as unknown as { surface: MemSurface }).surface.buf));
  }
  pass(SCENE_TICKS);
  console.log(scene.trip ?? "valley", `day ${scene.day}`, `slowest tick ${slowest.toFixed(1)} ms`);
});
const across = width * 2, sheet = new Uint8ClampedArray(across * height * (shots.length / 2) * 4);
shots.forEach((shot, i) => {
  for (let y = 0; y < height; y++) sheet.set(shot.subarray(y * width * 4, (y + 1) * width * 4), ((Math.floor(i / 2) * height + y) * across + (i % 2) * width) * 4);
});
writeFileSync(out, encodePng(across, height * (shots.length / 2), sheet));
