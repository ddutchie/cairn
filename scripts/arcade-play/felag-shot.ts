/**
 * Headless picture of A Little Fire's screens for playing with friends, one after another on one sheet.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/felag-shot.ts out.png [480x270] [touch|pointer|gamepad|remote]
 */
import { writeFileSync } from "node:fs";
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { LONG_WAIT } from "@cairn/shared/arcade/little-fire/net/felag";
import { devices } from "@cairn/shared/arcade/little-fire/net/test-devices";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";

const [out, size = "480x270", hand = "gamepad"] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
const { all: [me, first, second], pass } = devices([3, 2, 1]);
const { sim, fellowship } = me, felag = sim.felag!;
sim.resize(width, height);
if (hand === "gamepad" || hand === "remote") sim.setControllerConnected(hand);
if (hand === "pointer") sim.inputMode = "pointer";
const ren = new LittleFireRenderer(new MemBackend(), sim);
const shots: Uint8Array[] = [];
const shot = () => {
  for (let i = 0; i < 90; i++) { sim.t++; ren.draw(0); }
  const { buf } = (ren as unknown as { surface: MemSurface }).surface;
  shots.push(new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer));
};
pass(0.5); shot();
felag.show(); pass(0.1); shot();
felag.press("helpers"); pass(0.1); shot(); felag.press("back");
fellowship.seek(); pass(1); shot();
pass(LONG_WAIT / 60 + 1); shot();
for (const { fellowship: friend } of [first, second]) friend.seek();
pass(1);
fellowship.choose("range"); pass(0.5);
first.fellowship.choose("melee"); pass(0.5);
first.fellowship.setReady(true); pass(0.5);
shot();
second.fellowship.choose("magic"); pass(0.5);
for (const { fellowship: friend } of [me, second]) friend.setReady(true);
pass(3);
for (const player of all()) player.sim.storyCard = null;
pass(1);
const put = (i: number, x: number, y: number) => Object.assign(sim.players[i].body, { x, y, z: sim.surfaceZ(x, y) });
put(0, 0, 60); put(1, -34, 44); put(2, 420, -260);
felag.callOut(); shot();
felag.press("call:4");
fellowship.called(1, 2); fellowship.called(2, 0);
shot();
for (const player of all()) player.fellowship.pick = player.sim.local.heroClass;
(sim as unknown as { endRun(reason: string, focus: string): void }).endRun("THE FIRE WENT OUT", "fire");
pass(1.5); shot();
first.fellowship.tryAgain(true); pass(1); shot();
function all() { return [me, first, second]; }
const columns = width > height ? 2 : 4, rows = Math.ceil(shots.length / columns), line = width * 4;
const sheet = new Uint8ClampedArray(columns * rows * line * height);
shots.forEach((pixels, i) => {
  const left = (i % columns) * line, top = Math.floor(i / columns) * height;
  for (let y = 0; y < height; y++) sheet.set(pixels.subarray(y * line, (y + 1) * line), (top + y) * columns * line + left);
});
writeFileSync(out, encodePng(columns * width, rows * height, sheet));
console.log(`wrote ${out}`);
