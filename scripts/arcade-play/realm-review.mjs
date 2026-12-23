// Run with arcade:play serving on PORT. Each scene starts from a fresh game.
import { chromium } from "playwright";
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";
const dir = process.env.OUT ?? "/tmp/realm-review";
await mkdir(dir, { recursive: true });
const maps = ["bifrost", "muspelheim", "niflheim", "jotunheim", "svartalfheim", "helheim"];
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
  await page.goto(`http://localhost:${process.env.PORT ?? 4179}/?g=little-fire&w=${process.env.W ?? 233}&h=320&k=1&touch=${process.env.TOUCH ?? 1}&crisp=0`);
  await page.waitForFunction(() => window.sim && window.ren);
  await page.addScriptTag({ content: outputFiles[0].text });
  const scenes = process.argv.slice(2);
  for (const scene of scenes.length ? scenes : ["camp", ...maps]) {
    const result = await page.evaluate(name => {
      window.paused = true;
      const { sim: s, ren, maps: m } = window;
      s.startGame("melee");
      s.day = 13;
      s.fire.fuel = 90;
      const rs = s.realmSystem;
      if (name === "helheim") rs.enterHelheim();
      else {
        Object.assign(s.hero, rs.root);
        if (!s.climbWorldTree()) throw Error("Root closed");
        Object.assign(s.hero, m.DREAM);
        rs.takeEmber();
        rs.takeEmber();
        if (name !== "camp" && name !== "bifrost" && !rs["enter" + name[0].toUpperCase() + name.slice(1)]()) throw Error(name);
      }
      const point = {
        camp: m.DREAM, bifrost: m.bridgePoint(58), muspelheim: m.ventSpot(m.LAVA_VENTS[0]),
        niflheim: m.springSpot(m.HOT_SPRINGS[0]), jotunheim: m.giantSpot(m.GIANTS[0]),
        svartalfheim: m.forgeSpot(m.FORGES[0]), helheim: m.helSpot(),
      }[name];
      const y = point.y - (name === "camp" ? 0 : name === "bifrost" ? 30 : 122);
      const center = m[name[0] + "CenterX"];
      Object.assign(s.hero, { x: center ? center(y) : point.x, y, z: rs.floorZ(y) });
      s.bannerTimer = 0;
      s.setKey("KeyW", true);
      for (let i = 0; i < 12; i++) s.step();
      s.setKey("KeyW", false);
      ren.draw(0);
      const hit = ren.pickWorld(116, 180);
      return { moved: s.hero.y - y, hit, kind: s.realm?.kind };
    }, scene);
    console.log(scene, result);
    await page.locator("#c").screenshot({ path: `${dir}/${scene}.png` });
  }
} finally {
  await browser.close();
}
