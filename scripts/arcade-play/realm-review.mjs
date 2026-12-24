// Run with arcade:play serving on PORT. Each scene starts from a fresh game.
// HERO picks the class. "<realm>-fight" adds a wounded imp, one of the hero's shots
// and a shockwave, and fails if the realm draws none of them.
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
  await page.goto(`http://localhost:${process.env.PORT ?? 4179}/?g=little-fire&w=${process.env.W ?? 233}&h=320&k=1&touch=${process.env.TOUCH ?? 1}&crisp=0&duo=${process.env.DUO ?? 0}&cpu=${process.env.CPU ?? 0}`);
  await page.waitForFunction(() => window.sim && window.ren);
  await page.addScriptTag({ content: outputFiles[0].text });
  const scenes = process.argv.slice(2);
  for (const scene of scenes.length ? scenes : ["camp", ...maps]) {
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
        if (name !== "camp" && name !== "bifrost" && !rs["enter" + name[0].toUpperCase() + name.slice(1)]()) throw Error(name);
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
      const finish = {
        bifrost: m.bridgePoint(m.HEIMDALL_Y), muspelheim: m.surtrSpot(), niflheim: m.hvergelmirSpot(),
        jotunheim: m.hallSpot(), svartalfheim: m.smithSpot(), helheim: m.helSpot(),
      };
      const point = stage === "gate" ? finish[name] : name === "camp" && stage ?
        m.branchSpot(m.REALM_BRANCHES.find(b => b.id === stage)) : {
        camp: m.DREAM, bifrost: m.bridgePoint(58), muspelheim: m.ventSpot(m.LAVA_VENTS[0]),
        niflheim: m.springSpot(m.HOT_SPRINGS[0]), jotunheim: m.giantSpot(m.GIANTS[0]),
        svartalfheim: m.forgeSpot(m.FORGES[0]), helheim: m.helSpot(),
      }[name];
      const trail = m[name[0] + "Trail"];
      const side = stage === "left" ? -1 : stage === "right" ? 1 : 0;
      const y = stage === "fork" ? trail.start - 86 : side ? (trail.start + trail.end) / 2 - 20 : point.y - (stage === "deal" ? 65 : name === "camp" ? 23 : name === "bifrost" && !stage ? 30 : 122);
      const center = name === "bifrost" ? m.centerX : m[name[0] + "CenterX"];
      Object.assign(s.hero, { x: side ? trail.mid(y, side) : center ? center(y) : point.x, y, z: rs.floorZ(y) });
      if (stage === "flare") s.realm.ember = 30;
      if (name === "jotunheim" && stage === "shut") rs.toggleShutter();
      if (name === "svartalfheim") s.realm.openGates = m.GATES_Y.map(gy => gy < y + 40);
      s.bannerTimer = 0;
      s.setKey("KeyW", true);
      for (let i = 0; i < 12; i++) s.step();
      s.setKey("KeyW", false);
      if (stage === "fight") {
        const { x, y, z } = s.hero, spec = { vx: 0, vy: 0 };
        const tris = () => { ren.draw(0); return window.gpuStats().tris; };
        const bare = tris();
        const foe = { ...spec, id: 90001, kind: "imp", x: x + 14, y: y + 38, z: rs.floorZ(y + 38), yaw: Math.PI, hp: 9, maxHp: 18,
          speed: 1.35, damage: 0, hitFlash: 0, attackCd: 0, accent: "#ff6820", brain: { lunge: 0, cool: 0 } };
        s.enemies.push(foe);
        // Only Muspelheim and the bat realms draw foes of their own so far.
        if (name === "muspelheim" && tris() - bare < 150) throw Error("Foe not on its full rig in " + scene);
        const before = tris();
        s.hero.attackCd = 0;
        if (hero === "melee") s.shockwaves.push({ x, y: y + 20, z: z + 2, r: 24, maxR: 32, life: 12, maxLife: 16, color: "#ffbe62" });
        else {
          s.performAction(foe.x, foe.y);
          if (!s.projectiles.length) throw Error("No shot fired in " + scene);
          for (const p of s.projectiles) { p.x += p.vx * 3; p.y += p.vy * 3; }
        }
        if (tris() <= before) throw Error("Attack not drawn in " + scene);
        s.hero.attackCd = 0;
      }
      ren.draw(0);
      const ty = s.hero.y + (name === "camp" && stage ? -8 : 9);
      const tx = side ? trail.mid(ty, side) : s.hero.x;
      const pt = ren.toScreen2D(ren.lastCam, tx, ty, rs.floorZ(ty));
      const hit = ren.pickWorld(pt.x, pt.y);
      if (hit && Math.hypot(hit.x - tx, hit.y - ty) > 3) throw Error("Misplaced tap in " + scene);
      if (side) {
        const gap = ren.toScreen2D(ren.lastCam, trail.center(ty), ty, rs.floorZ(ty));
        if (gap && ren.pickWorld(gap.x, gap.y)) throw Error("Picked void in " + scene);
      }
      if (hit && !rs.helBargainOpen && !s.realm.catchT) {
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
