/**
 * Plays every World Tree realm down both forks with each class and prints how
 * long and how dangerous it was, then two hashes per realm:
 *
 *   play  the hero, foes, shots, ember and score on every tick
 *   draw  the painter calls, framebuffer and GPU records of the trip
 *
 *   npm run arcade:realms
 *   npm run arcade:realms -- niflheim helheim
 *
 * A change that should not touch a realm must leave its hashes alone. Helheim is
 * reached through a real cavern with HP pinned high, so its trip starts after that.
 */
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import type { HeroClass } from "@cairn/shared/arcade/little-fire/models";
import { playRealm } from "@cairn/shared/arcade/little-fire/realm-playthrough";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { drawHasher } from "./draw-hash";

// Pinned, so nothing decorative differs between two runs of the same code.
let clock = 1_000_000;
Date.now = () => clock;
// The ground is baked to a budget in real milliseconds: a busy machine would draw it later.
performance.now = () => clock;
let rngSeed = 7;
Math.random = () => (rngSeed = (rngSeed * 16807) % 2147483647) / 2147483647;

const REALMS = ["bifrost", "niflheim", "jotunheim", "svartalfheim", "muspelheim", "helheim"] as const;
const CLASSES: HeroClass[] = ["melee", "range", "magic"];
const DRAW_EVERY = 12;
const asked = process.argv.slice(2);
const unknown = asked.filter((id) => !(REALMS as readonly string[]).includes(id));
if (unknown.length) throw new Error(`Unknown realm: ${unknown.join(", ")} (use ${REALMS.join(", ")})`);

for (const id of REALMS) {
  if (asked.length && !asked.includes(id)) continue;
  // Each realm from the same start, so its hashes don't turn on which ran before it.
  clock = 1_000_000;
  rngSeed = 7;
  const play = drawHasher(() => {});
  const draw = drawHasher(() => { clock += 16; });
  for (const cls of CLASSES) {
    for (const side of [-1, 1] as const) {
      const sim = new LittleFireSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch" });
      sim.standaloneSeed = 17;
      const ren = new LittleFireRenderer(draw.tracing, sim);
      const foes = new Set<number>(), kinds = new Set<string>();
      let ticks = 0, hp = 0, lost = 0, from = 0, to = 0, shots = 0;
      for (const at of playRealm(sim, id, cls, side)) {
        const realm = sim.realm;
        if (realm && (at === "travel" || at === "descent")) {
          if (!ticks) { hp = sim.hero.hp; from = realm.ember; }
          lost += Math.max(0, hp - sim.hero.hp);
          hp = sim.hero.hp;
          to = realm.ember;
          for (const e of sim.enemies) { foes.add(e.id); kinds.add(e.kind); }
          shots = Math.max(shots, sim.projectiles.length);
          for (const v of [sim.hero.x, sim.hero.y, sim.hero.z, sim.hero.hp, realm.ember, sim.score]) play.mixVal(v);
          for (const e of sim.enemies) for (const v of [e.id, e.x, e.y, e.z, e.hp]) play.mixVal(v);
          for (const p of sim.projectiles) for (const v of [p.x, p.y, p.z]) play.mixVal(v);
          if (ticks++ % DRAW_EVERY === 0) draw.drawScreen(cls, ren);
        }
        sim.step();
        sim.soundCues.length = 0;
      }
      if (!ticks) throw new Error(`${id} ${cls}: the trip never started`);
      console.log(`${id.padEnd(12)} ${cls.padEnd(5)} ${side < 0 ? "left " : "right"} ${(ticks / 60).toFixed(1).padStart(5)}s  foes=${foes.size} (${[...kinds].join(", ") || "none"})  hpLost=${lost}  ember ${from.toFixed(1)}→${to.toFixed(1)}  shots=${shots}  ${sim.storyCard?.title ?? "no card"}`);
    }
  }
  console.log(`${id.padEnd(12)} play ${play.take()}  draw ${draw.take()}\n`);
}
