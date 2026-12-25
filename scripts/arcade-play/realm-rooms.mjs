// Run with arcade:play serving on PORT. Plays a realm built of rooms with the realm bot
// and captures every room at each of the given seconds after walking in.
//
//   OUT=<dir> HERO=range SIDE=1 AT=1,5 node scripts/arcade-play/realm-rooms.mjs svartalfheim [room…]
import { chromium } from "playwright";
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
const [realm, ...only] = process.argv.slice(2);
if (!realm) throw new Error("Name a realm");
const dir = process.env.OUT ?? "/tmp/realm-rooms";
const hero = process.env.HERO ?? "magic", side = Number(process.env.SIDE ?? -1), day = Number(process.env.DAY ?? 0) || undefined;
const at = (process.env.AT ?? "1,5").split(",").map(Number);
await mkdir(dir, { recursive: true });
const { outputFiles } = await build({
  entryPoints: ["shared/arcade/little-fire/realm-playthrough.ts"], bundle: true, write: false, globalName: "play",
});
const browser = await chromium.launch({ channel: "chrome", args: ["--use-gl=angle", "--use-angle=swiftshader"] });
try {
  const page = await browser.newPage();
  page.on("pageerror", error => { console.error(error.message); process.exitCode = 1; });
  await page.goto(`http://localhost:${process.env.PORT ?? 4179}/?g=little-fire&w=${process.env.W ?? 233}&h=${process.env.H ?? 339}&k=1&touch=1&crisp=0&cpu=${process.env.CPU ?? 0}`);
  await page.waitForFunction(() => window.sim && window.ren);
  await page.addScriptTag({ content: outputFiles[0].text });
  await page.evaluate(({ realm, hero, side, day }) => {
    window.paused = true;
    window.sim.standaloneSeed = 17;
    window.run = window.play.playRealm(window.sim, realm, hero, side, day);
    window.since = 0;
    window.room = -1;
    window.sim.hero.guard = 0;
  }, { realm, hero, side, day });
  for (;;) {
    const shot = await page.evaluate(({ at, only, cheat }) => {
      const { sim: s, ren, run } = window;
      for (;;) {
        if (run.next().done || !s.realm && window.room >= 0) return null;
        s.step();
        const rooms = s.realm?.rooms;
        if (!rooms) continue;
        // The pictures matter here, not the fight: never let it end early.
        if (cheat) s.hero.hp = Math.max(s.hero.hp, s.hero.maxHp * 0.4);
        if (rooms.reached !== window.room) { window.room = rooms.reached; window.since = 0; }
        else window.since++;
        const next = at.find(t => window.since <= t * 60);
        if (next === undefined || only.length && !only.includes(String(window.room))) continue;
        const left = next * 60 - window.since;
        if (left <= 60 && left % 3 === 0) ren.draw(0);
        if (left) continue;
        const stats = window.gpuStats();
        return { room: window.room, t: next, draws: stats.calls, triangles: stats.tris, hp: Math.round(s.hero.hp), ember: s.realm.ember.toFixed(1), foes: s.enemies.length };
      }
    }, { at, only, cheat: !process.env.FAIR });
    if (!shot) break;
    console.log(realm, JSON.stringify(shot));
    await page.locator("#c").screenshot({ path: `${dir}/${realm}-${shot.room}-${shot.t}${side > 0 ? "r" : ""}.png` });
  }
} finally {
  await browser.close();
}
