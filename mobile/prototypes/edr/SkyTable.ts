/**
 * The sky lab's day: A Little Fire's own daylight, sun or moon and clearing sky
 * across one full cycle, sampled from the game code (not copied), for
 * `make-project.rb` to bundle as SkyTable.json.
 */
import { rigSun } from "../../../shared/arcade/pixel/daycycle";
import { skyTarget } from "../../../shared/arcade/little-fire/biomes";
import { LittleFireSim } from "../../../shared/arcade/little-fire/sim";
import { CYCLE_FRAMES } from "../../../shared/arcade/little-fire/tuning";

const daylight = Object.getOwnPropertyDescriptor(LittleFireSim.prototype, "daylight")!.get!;
const SAMPLES = 480;
const rows: number[][] = [];
for (let i = 0; i < SAMPLES; i++) {
  const f = i / SAMPLES;
  const day = daylight.call({ cycleTick: f * CYCLE_FRAMES }) as number;
  const sun = rigSun(day, f);
  const sky = skyTarget("clearing", day);
  // f, day, sun dir xyz, sun colour rgb, sky top rgb, horizon rgb (0..255)
  rows.push([f, day, sun.dirX, sun.dirY, sun.dirZ, sun.r, sun.g, sun.b, ...sky.top, ...sky.hor].map(v => Math.round(v * 10000) / 10000));
}
process.stdout.write(JSON.stringify(rows));
