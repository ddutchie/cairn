// Run from the repository root with node scripts/arcade-play/check-acoustics.mjs.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright";

const fixture = await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      import { LittleFireSim } from "./shared/arcade/little-fire/sim";
      import { LittleFireRenderer } from "./shared/arcade/little-fire/render";
      import { setArcadeFx } from "./shared/arcade/pixel/fx-settings";
      import { createCanvasBackend } from "./src/components/arcade/pixel/canvas-backend";

      const sim = new LittleFireSim({ width: 220, height: 320 });
      sim.startGame("range");
      sim.calm = true;
      const renderer = new LittleFireRenderer(createCanvasBackend(document.querySelector("canvas")), sim);
      setArcadeFx({ acoustics: true, debug3d: "acoustics", quality: "low", bloom: false, weather: false });

      async function measure(space, x, y) {
        Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
        sim.acousticSample = undefined;
        const times = [];
        let strongest;
        // Several probe intervals let the camera settle and the fence complete.
        for (let i = 0; i < 6; i++) {
          const start = performance.now();
          renderer.draw();
          times.push(performance.now() - start);
          const reflection = sim.weaponReflection;
          if (reflection && reflection.gain > (strongest?.gain ?? 0)) strongest = reflection;
          await new Promise(resolve => setTimeout(resolve, 52));
        }
        times.sort((a, b) => a - b);
        return { space, reflection: strongest ?? null, medianDrawMs: times[3] };
      }

      window.measureAcoustics = async () => {
        const clearing = await measure("clearing", 0, 0);
        const ruin = sim.rocks.find(rock => rock.kind === "ruin");
        const ruinWall = await measure("ruins", ruin.x, ruin.y + 25);
        sim.caveEntrance = { x: sim.hero.x, y: sim.hero.y, z: 0 };
        if (!sim.enterCave()) throw new Error("Could not enter the test cave");
        const y = sim.hero.y + 30;
        const cave = await measure("cave", 0, y);
        const caveSide = await measure("cave-side", -24, y);
        let impact = null;
        for (let attempt = 0; attempt < 3 && !impact; attempt++) {
          const { x, y, z } = sim.hero;
          sim.impactProbe = {
            source: [x + 4, y + 4, z + 9],
            listener: [x, y, z + 11],
            unitsPerMeter: 10,
            space: sim.cave,
            impact: { event: "impact-magic", gain: 1, at: Date.now() },
          };
          for (let frame = 0; frame < 6 && !impact; frame++) {
            renderer.draw();
            impact = sim.impactEcho ?? null;
            await new Promise(resolve => setTimeout(resolve, 12));
          }
        }
        return { scenes: [clearing, ruinWall, cave, caveSide], impact };
      };
    `,
  },
  bundle: true,
  write: false,
  format: "iife",
  alias: { "@cairn/shared": resolve("shared") },
});

const browser = await chromium.launch({ args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage({ viewport: { width: 220, height: 320 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.setContent("<canvas></canvas>");
  await page.addScriptTag({ content: fixture.outputFiles[0].text });
  const results = await page.evaluate(() => window.measureAcoustics());
  console.log(JSON.stringify(results, null, 2));
  assert.deepEqual(pageErrors, []);
  const [clearing, ruins, cave, side] = results.scenes.map((scene) => scene.reflection);
  assert.equal(clearing, null, "The open clearing should have no qualifying bounce");
  assert.ok(ruins?.delayMs > 10, "The ruins should produce an early reflection");
  assert.ok(cave?.gain > ruins.gain, "The enclosed cave should produce a stronger reflection");
  assert.ok(side && Math.abs(side.pan - cave.pan) > 0.03, "Moving in the cave should change the arrival direction");
  assert.equal(results.impact?.event, "impact-magic", "The probe should return an echo for a positioned impact");
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
} finally {
  await browser.close();
}
