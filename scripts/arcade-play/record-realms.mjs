// Offline 30 fps review exports. Requires Chrome and ffmpeg. No live clock or audio.
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const output = resolve("scratch/realms");
await mkdir(output, { recursive: true });
const names = ["muspelheim", "bifrost", "niflheim", "jotunheim", "svartalfheim", "helheim"];
const fixture = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { LittleFireSim } from "./shared/arcade/little-fire/sim";
      import { LittleFireRenderer } from "./shared/arcade/little-fire/render";
      import { playRealm } from "./shared/arcade/little-fire/realm-playthrough";
      import { createCanvasBackend } from "./src/components/arcade/pixel/canvas-backend";
      const canvas = document.querySelector("canvas");
      const sim = new LittleFireSim({ width: 320, height: 320 });
      const renderer = new LittleFireRenderer(createCanvasBackend(canvas), sim);
      function* record(id) {
        const holds = { mouth: 36, root: 36, take: 9, arch: 44, altar: 35, bargain: 75 };
        let tick = 0;
        for (const stage of playRealm(sim, id, "melee", window.side)) {
          sim.step();
          sim.events.length = sim.soundCues.length = 0;
          if (window.side === 1 && (stage === "cave" || stage === "mouth")) continue;
          if (++tick % 2 && !holds[stage]) continue;
          renderer.draw(0);
          yield holds[stage] ?? 1;
        }
        if (sim.realm || sim.realmSystem.lastTrip?.destination !== id || sim.realmSystem.lastTrip.outcome === "fell")
          throw Error("Route did not complete: " + id);
        for (let i = 0; i < 300; i++) {
          if (i === 180) sim.dismissStoryCard();
          sim.step();
          if (i % 2) continue;
          renderer.draw(0);
          yield 1;
        }
      }
      const frames = record(window.route);
      window.batch = () => {
        const result = [];
        for (let i = 0; i < 10; i++) {
          const next = frames.next();
          if (next.done) break;
          result.push([next.value, canvas.toDataURL("image/png").split(",")[1]]);
        }
        return result;
      };
    `,
  },
  bundle: true, write: false, alias: { "@cairn/shared": resolve("shared") },
});
const browser = await chromium.launch({ channel: "chrome" });
try {
  const requested = process.argv.slice(2);
  const routes = requested.length ? requested : names;
  for (const name of routes) for (const side of [-1, 1]) {
    if (!names.includes(name)) throw Error("Unknown route " + name);
    const page = await browser.newPage();
    await page.setContent('<canvas width="320" height="320"></canvas>');
    await page.evaluate(([n, dir]) => { window.route = n; window.side = dir; }, [name, side]);
    await page.addScriptTag({ content: fixture.outputFiles[0].text });
    const file = output + "/" + name + (side === -1 ? "-left" : "-right") +
      (name === "helheim" ? side === -1 ? "-boosted-hp" : "-from-altar-boosted-hp" : "");
    const ff = spawn("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", "30", "-i", "-",
      "-vf", "scale=960:960:flags=neighbor", "-c:v", "libx264", "-preset", "veryfast", "-crf", "15", "-pix_fmt", "yuv420p",
      "-movflags", "+faststart", file + ".part.mp4"], { stdio: ["pipe", "ignore", "inherit"] });
    const exit = once(ff, "close");
    let count = 0;
    try {
      while (true) {
        const frames = await page.evaluate(() => window.batch());
        if (!frames.length) break;
        for (const [copies, png] of frames) {
          const buf = Buffer.from(png, "base64");
          for (let i = 0; i < copies; i++) {
            if (!ff.stdin.write(buf)) await once(ff.stdin, "drain");
            if (++count % 300 === 0) console.log(name, count);
          }
        }
      }
    } finally {
      ff.stdin.end();
      await page.close();
    }
    if ((await exit)[0] !== 0) throw Error("Encoder failed");
    await rename(file + ".part.mp4", file + ".mp4");
    console.log("Saved", file, count);
  }
} finally {
  await browser.close();
}
