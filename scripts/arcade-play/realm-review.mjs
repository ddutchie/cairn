// Run with arcade:play serving on PORT. Each scene starts from a fresh game.
// HERO picks the class. "camp-<realm>" stands at that realm's arch.
// Realms built of rooms are captured by realm-rooms.mjs instead.
import { chromium } from "playwright";
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
const dir = process.env.OUT ?? "/tmp/realm-review";
await mkdir(dir, { recursive: true });
const maps = ["dream-camp"];
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: maps.map(m =>
    `export * from "./shared/arcade/little-fire/${m}";`).join("\n") },
  bundle: true, write: false, globalName: "maps",
});
const browser = await chromium.launch({
  channel: "chrome", args: ["--use-gl=angle", "--use-angle=swiftshader"],
});
try {
  const page = await browser.newPage();
  page.on("pageerror", error => { console.error(error.message); process.exitCode = 1; });
  await page.goto(`http://localhost:${process.env.PORT ?? 4179}/?g=little-fire&w=${process.env.W ?? 233}&h=320&k=1&touch=${process.env.TOUCH ?? 1}&crisp=0&duo=${process.env.DUO ?? 0}&cpu=${process.env.CPU ?? 0}`);
  await page.waitForFunction(() => window.sim && window.ren);
  await page.addScriptTag({ content: outputFiles[0].text });
  const scenes = process.argv.slice(2);
  for (const scene of scenes.length ? scenes : ["camp"]) {
    const result = await page.evaluate(({ scene, hero }) => {
      const [name, stage] = scene.split("-");
      window.paused = true;
      const { sim: s, ren, maps: m } = window;
      s.standaloneSeed = 17;
      s.startGame(hero);
      s.day = 13;
      s.fire.fuel = 90;
      const rs = s.realmSystem;
      if (name === "home") {
        Object.assign(rs, { hasGrate: true, hasHearthstone: true, rimeResinDay: s.day,
          lastTrip: { destination: "muspelheim", gift: "coal", day: s.day, outcome: "heimdall", emberLeft: 15 } });
        for (let i = 0; i < 144; i++) s.step();
        ren.draw(0);
        return { kind: "home" };
      }
      if (name === "helheim") rs.enterHelheim();
      else {
        Object.assign(s.hero, rs.root);
        if (!s.climbWorldTree()) throw Error("Root closed");
        Object.assign(s.hero, m.DREAM);
        rs.takeEmber();
        rs.takeEmber();
        if (name !== "camp" && !rs["enter" + name[0].toUpperCase() + name.slice(1)]()) throw Error(name);
      }
      if (name === "greybox") {
        s.setKey("KeyW", true);
        for (let i = 0; i < 150; i++) s.step();
        s.setKey("KeyW", false);
        ren.draw(0);
        const stats = window.gpuStats();
        const pt = ren.toScreen2D(ren.lastCam, s.hero.x, s.hero.y - 9, s.hero.z);
        const hit = ren.pickWorld(pt.x, pt.y);
        return { moved: 1, hit, kind: s.realm?.kind, draws: stats.calls, triangles: stats.tris, foes: s.enemies.length, hp: s.hero.hp};
      }
      const point = stage ? m.branchSpot(m.REALM_BRANCHES.find(b => b.id === stage)) : m.DREAM;
      const y = point.y - 23;
      Object.assign(s.hero, { x: point.x, y, z: 0 });
      s.bannerTimer = 0;
      s.setKey("KeyW", true);
      for (let i = 0; i < 12; i++) s.step();
      s.setKey("KeyW", false);
      ren.draw(0);
      const tx = s.hero.x, ty = s.hero.y + (stage ? -8 : 9);
      const pt = ren.toScreen2D(ren.lastCam, tx, ty, 0);
      const hit = ren.pickWorld(pt.x, pt.y);
      if (hit && Math.hypot(hit.x - tx, hit.y - ty) > 3) throw Error("Misplaced tap in " + scene);
      if (hit && !rs.helBargainOpen) {
        s.down(pt.x, pt.y);
        s.up();
        if (!s.moveTarget && !s.hero.attackCd) throw Error(JSON.stringify({scene,hit, hero:[s.hero.x,s.hero.y], walkable:rs.walkable(hit.x,hit.y), state:s.state, card:s.storyCard?.title, cutaway:!!s.cutaway}));
      }
      const stats = window.gpuStats();
      return { moved: s.hero.y - y, hit, kind: s.realm?.kind, draws: stats.calls, triangles: stats.tris };
    }, { scene, hero: process.env.HERO ?? "melee" });
    if (scene !== "home" && (!result.hit || result.moved <= 0 || !result.kind)) throw Error(JSON.stringify({ scene, ...result }));
    if (process.env.PROFILE) {
      const samples = await page.evaluate(async () => {
        const times = [];
        for (let i = 0; i < 65; i++) {
          await new Promise(requestAnimationFrame);
          const start = performance.now();
          window.ren.draw(0);
          if (i >= 5) times.push(performance.now() - start);
        }
        return times.sort((a, b) => a - b);
      });
      result.drawP95 = samples[56].toFixed(2);
      result.over20ms = samples.filter(t => t > 20).length;
    }
    console.log(scene, JSON.stringify(result));
    await page.locator("#c").screenshot({ path: `${dir}/${scene}.png` });
  }
} finally {
  await browser.close();
}
