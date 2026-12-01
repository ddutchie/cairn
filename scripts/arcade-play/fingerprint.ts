/**
 * Determinism check for A Little Fire refactors. Plays 24 seeded autopilot
 * nights (3 classes × nights 2/4/5/6 × plain/upgraded; night 5 brings the
 * Cinder Titan) and one cavern per class (crawlers, nests, dormant foes, the
 * cavern boss). Hashes every foe and penguin, the hero, the fire and the score
 * on every tick, and counts each foe sound cue so you can see which behaviours
 * the run exercised.
 *
 * Then it renders two seeded evenings (late day into night, with penguins,
 * stalkers and the rest) through the software rasterizer and hashes the
 * framebuffer, so render refactors can be checked the same way.
 *
 *   npm run arcade:fingerprint
 *
 * A behaviour-preserving refactor must print the same hash and cue counts
 * before and after. A changed hash means the tick order, RNG draws or tuning
 * moved; that is a gameplay change and needs its own review.
 */
import { DEMO_ARCADE_PROJECTS } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { Autopilot, playCaveFixture, playNight, setupNight } from "@cairn/shared/arcade/little-fire/autopilot";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";

let h = 0x811c9dc5;
const mix = (n: number) => {
  h ^= Math.round(n * 1000) | 0;
  h = Math.imul(h, 0x01000193) >>> 0;
};
const cues = new Map<string, number>();
/** Distinct foes seen, per kind (id ranges repeat across runs, hence the run prefix). */
const seen = new Map<string, Set<string>>();
let run = 0;

for (const cls of ["range", "magic", "melee"] as HeroClass[]) {
  for (const day of [2, 4, 5, 6]) {
    for (const upgraded of [false, true]) {
      const sim = new LittleFireSim({ width: 233, height: 320, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
      const step = sim.step.bind(sim);
      run++;
      sim.step = () => {
        step();
        for (const c of sim.soundCues) if (c.event.startsWith("foe-")) cues.set(c.event, (cues.get(c.event) ?? 0) + 1);
        sim.soundCues.length = 0;
        for (const e of sim.enemies) { (seen.get(e.kind) ?? seen.set(e.kind, new Set()).get(e.kind)!).add(`${run}:${e.id}`); mix(e.id); mix(e.x); mix(e.y); mix(e.z); mix(e.hp); mix(e.yaw); }
        mix(sim.hero.x); mix(sim.hero.y); mix(sim.hero.hp); mix(sim.fire.fuel);
        for (const p of sim.penguins) { mix(p.id); mix(p.x); mix(p.y); mix(p.z); }
        mix(sim.score);
      };
      const r = playNight(sim, cls, day, upgraded, new Autopilot());
      console.log(`${cls.padEnd(5)} night ${day} ${upgraded ? "upgraded" : "plain   "} kills=${r.kills} minHp=${r.minHp} minFuel=${r.minFuel} score=${sim.score} ${r.endState}`);
      if (day === 2 && !upgraded && sim.state === "play") {
        const cave = playCaveFixture(sim, false);
        console.log(`${cls.padEnd(5)} cavern  ${cave.result} in ${cave.frames} ticks, hp=${sim.hero.hp} score=${sim.score}`);
      }
    }
  }
}
console.log("\nfoes seen:");
for (const [kind, ids] of [...seen].sort()) console.log(`  ${kind.padEnd(22)} ${ids.size}`);
console.log("\nfoe cues:");
for (const [event, n] of [...cues].sort()) console.log(`  ${event.padEnd(22)} ${n}`);
console.log(`\nhash ${h.toString(16)}`);

// ── Pixels ──
const noop = () => {};
const backend = {
  createSurface(width: number, height: number): PixelSurface<unknown, number> {
    let sw = width, sh = height, frame = 0;
    return {
      get W() { return sw; },
      get H() { return sh; },
      resize(nw: number, nh: number) { sw = nw; sh = nh; },
      clear: noop, snapshot: () => ++frame, toImage: () => null,
      drawRect: noop, drawStrokeRect: noop, drawCircle: noop, drawLine: noop, drawImage: noop, drawImageRect: noop,
      drawRGBA: noop, drawTintedImage: noop, drawSprite: noop, drawStack: noop, drawShadow: noop, drawGlyphs: noop,
      clipRect(_x: number, _y: number, _w: number, _h: number, fn: () => void) { fn(); },
    } as PixelSurface<unknown, number>;
  },
  makeImage: () => ({}),
  makeAtlas: (model: unknown) => ({ model, image: {}, shadow: {} }),
} as unknown as PixelBackend<unknown, number>;

let px = 0x811c9dc5, frames = 0;
for (const [cls, day] of [["range", 4], ["melee", 2]] as const) {
  const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", projects: DEMO_ARCADE_PROJECTS });
  const ren = new LittleFireRenderer(backend, sim);
  setupNight(sim, cls, day, true);
  sim.cycleTick -= 1500; // late afternoon, so penguins visit before the raid
  const bot = new Autopilot();
  for (let i = 0; i < 2400 && sim.state === "play"; i++) {
    bot.tick(sim);
    sim.step();
    sim.soundCues.length = 0;
    if (i % 4) continue;
    ren.draw(0);
    frames++;
    const buf = (ren as unknown as { fb: { buf32: Uint32Array } }).fb.buf32;
    for (let k = 0; k < buf.length; k += 7) {
      px ^= buf[k];
      px = Math.imul(px, 0x01000193) >>> 0;
    }
  }
}
console.log(`pixels ${px.toString(16)} (${frames} frames)`);
